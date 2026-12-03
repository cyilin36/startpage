/**
 * 构建期单文件插件拆分器：
 * 从统一入口 `plugins/<id>/src/index.ts` 中解析默认导出的插件对象，
 * 按目标端（client / server）裁剪对应生命周期钩子，并通过作用域感知的
 * 死代码与未引用导入消除，保证服务端代码与 `node:*` 依赖不会进入浏览器产物。
 */
import ts from 'typescript';

const CLIENT_HOOKS = new Set(['mount', 'update', 'unmount', 'onAction']);
const SERVER_HOOKS = new Set(['server']);

function unwrapExpression(expr) {
  let current = expr;
  while (current) {
    if (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isNonNullExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    if (ts.isCallExpression(current) && current.arguments.length >= 1) {
      current = current.arguments[0];
      continue;
    }
    break;
  }
  return current;
}

function findTopLevelVariableInitializer(sourceFile, name) {
  for (const stmt of sourceFile.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === name && decl.initializer) {
        return decl.initializer;
      }
    }
  }
  return undefined;
}

/** 定位默认导出中的插件对象字面量。 */
export function findPluginObjectLiteral(sourceFile) {
  for (const stmt of sourceFile.statements) {
    if (!ts.isExportAssignment(stmt) || stmt.isExportEquals) continue;
    let candidate = unwrapExpression(stmt.expression);
    if (candidate && ts.isIdentifier(candidate)) {
      const init = findTopLevelVariableInitializer(sourceFile, candidate.text);
      if (init) candidate = unwrapExpression(init);
    }
    if (candidate && ts.isObjectLiteralExpression(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function propertyNameOf(prop) {
  if (
    !ts.isPropertyAssignment(prop) &&
    !ts.isShorthandPropertyAssignment(prop) &&
    !ts.isMethodDeclaration(prop) &&
    !ts.isGetAccessorDeclaration(prop) &&
    !ts.isSetAccessorDeclaration(prop)
  ) {
    return undefined;
  }
  if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
    return prop.name.text;
  }
  return undefined;
}

/** 探测单文件插件是否包含浏览器端钩子（mount）与服务端钩子（server）。 */
export function inspectPluginSource(sourceText, filePath = 'index.ts') {
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);
  const obj = findPluginObjectLiteral(sourceFile);
  if (!obj) {
    return { found: false, hasClient: true, hasServer: false };
  }
  const names = new Set();
  for (const prop of obj.properties) {
    const name = propertyNameOf(prop);
    if (name) names.add(name);
  }
  return {
    found: true,
    hasClient: names.has('mount') || names.has('onAction'),
    hasServer: names.has('server'),
  };
}

function collectBindingNames(bindingName, out = new Set()) {
  if (!bindingName) return out;
  if (ts.isIdentifier(bindingName)) {
    out.add(bindingName.text);
  } else if (ts.isObjectBindingPattern(bindingName)) {
    for (const el of bindingName.elements) {
      collectBindingNames(el.name, out);
    }
  } else if (ts.isArrayBindingPattern(bindingName)) {
    for (const el of bindingName.elements) {
      if (ts.isBindingElement(el)) collectBindingNames(el.name, out);
    }
  }
  return out;
}

function collectBlockBindings(statements, target) {
  for (const stmt of statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        collectBindingNames(decl.name, target);
      }
    } else if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && stmt.name) {
      target.add(stmt.name.text);
    }
  }
}

function collectFreeValueRefs(node, outerShadowed, out = new Set()) {
  if (!node) return out;

  function visitPropertyName(nameNode, shadowed) {
    if (nameNode && ts.isComputedPropertyName(nameNode)) {
      visit(nameNode.expression, shadowed);
    }
  }

  function visitBindingPattern(nameNode, shadowed) {
    if (!nameNode) return;
    if (ts.isObjectBindingPattern(nameNode)) {
      for (const el of nameNode.elements) {
        if (el.propertyName) visitPropertyName(el.propertyName, shadowed);
        visitBindingPattern(el.name, shadowed);
        if (el.initializer) visit(el.initializer, shadowed);
      }
    } else if (ts.isArrayBindingPattern(nameNode)) {
      for (const el of nameNode.elements) {
        if (ts.isBindingElement(el)) {
          visitBindingPattern(el.name, shadowed);
          if (el.initializer) visit(el.initializer, shadowed);
        }
      }
    }
  }

  function visitFunctionLike(fnNode, shadowed) {
    const next = new Set(shadowed);
    if ((ts.isFunctionDeclaration(fnNode) || ts.isFunctionExpression(fnNode)) && fnNode.name) {
      next.add(fnNode.name.text);
    }
    for (const param of fnNode.parameters) {
      collectBindingNames(param.name, next);
    }
    for (const param of fnNode.parameters) {
      visitBindingPattern(param.name, next);
      if (param.initializer) visit(param.initializer, next);
    }
    if (fnNode.body) {
      if (ts.isBlock(fnNode.body)) {
        const bodyScope = new Set(next);
        collectBlockBindings(fnNode.body.statements, bodyScope);
        for (const stmt of fnNode.body.statements) visit(stmt, bodyScope);
      } else {
        visit(fnNode.body, next);
      }
    }
  }

  function visit(current, shadowed) {
    if (!current) return;
    if (
      ts.isTypeNode(current) ||
      ts.isInterfaceDeclaration(current) ||
      ts.isTypeAliasDeclaration(current) ||
      ts.isImportDeclaration(current) ||
      ts.isImportEqualsDeclaration(current)
    ) {
      return;
    }

    if (ts.isIdentifier(current)) {
      if (!shadowed.has(current.text)) out.add(current.text);
      return;
    }

    if (ts.isPropertyAccessExpression(current)) {
      visit(current.expression, shadowed);
      return;
    }

    if (ts.isMetaProperty(current) || ts.isThisTypeNode(current)) {
      return;
    }

    if (ts.isPropertyAssignment(current)) {
      visitPropertyName(current.name, shadowed);
      visit(current.initializer, shadowed);
      return;
    }

    if (ts.isShorthandPropertyAssignment(current)) {
      if (!shadowed.has(current.name.text)) out.add(current.name.text);
      if (current.objectAssignmentInitializer) visit(current.objectAssignmentInitializer, shadowed);
      return;
    }

    if (
      ts.isFunctionDeclaration(current) ||
      ts.isFunctionExpression(current) ||
      ts.isArrowFunction(current)
    ) {
      visitFunctionLike(current, shadowed);
      return;
    }

    if (
      ts.isMethodDeclaration(current) ||
      ts.isGetAccessorDeclaration(current) ||
      ts.isSetAccessorDeclaration(current) ||
      ts.isConstructorDeclaration(current)
    ) {
      visitPropertyName(current.name, shadowed);
      visitFunctionLike(current, shadowed);
      return;
    }

    if (ts.isClassDeclaration(current) || ts.isClassExpression(current)) {
      const next = new Set(shadowed);
      if (current.name) next.add(current.name.text);
      if (current.heritageClauses) {
        for (const clause of current.heritageClauses) {
          if (clause.token === ts.SyntaxKind.ExtendsKeyword) {
            for (const typeNode of clause.types) visit(typeNode.expression, next);
          }
        }
      }
      for (const member of current.members) {
        if (ts.isPropertyDeclaration(member)) {
          visitPropertyName(member.name, next);
          if (member.initializer) visit(member.initializer, next);
        } else if (ts.isClassStaticBlockDeclaration(member)) {
          visit(member.body, next);
        } else {
          visit(member, next);
        }
      }
      return;
    }

    if (ts.isBlock(current)) {
      const next = new Set(shadowed);
      collectBlockBindings(current.statements, next);
      for (const stmt of current.statements) visit(stmt, next);
      return;
    }

    if (ts.isCaseBlock(current)) {
      const next = new Set(shadowed);
      for (const clause of current.clauses) {
        collectBlockBindings(clause.statements, next);
      }
      for (const clause of current.clauses) {
        if (ts.isCaseClause(clause)) visit(clause.expression, next);
        for (const stmt of clause.statements) visit(stmt, next);
      }
      return;
    }

    if (ts.isForStatement(current)) {
      const next = new Set(shadowed);
      if (current.initializer && ts.isVariableDeclarationList(current.initializer)) {
        for (const decl of current.initializer.declarations) collectBindingNames(decl.name, next);
        for (const decl of current.initializer.declarations) {
          visitBindingPattern(decl.name, next);
          if (decl.initializer) visit(decl.initializer, next);
        }
      } else if (current.initializer) {
        visit(current.initializer, next);
      }
      if (current.condition) visit(current.condition, next);
      if (current.incrementor) visit(current.incrementor, next);
      visit(current.statement, next);
      return;
    }

    if (ts.isForInStatement(current) || ts.isForOfStatement(current)) {
      const next = new Set(shadowed);
      if (ts.isVariableDeclarationList(current.initializer)) {
        for (const decl of current.initializer.declarations) collectBindingNames(decl.name, next);
        for (const decl of current.initializer.declarations) {
          visitBindingPattern(decl.name, next);
          if (decl.initializer) visit(decl.initializer, next);
        }
      } else {
        visit(current.initializer, next);
      }
      visit(current.expression, next);
      visit(current.statement, next);
      return;
    }

    if (ts.isCatchClause(current)) {
      const next = new Set(shadowed);
      if (current.variableDeclaration) {
        collectBindingNames(current.variableDeclaration.name, next);
        visitBindingPattern(current.variableDeclaration.name, next);
      }
      visit(current.block, next);
      return;
    }

    if (ts.isVariableDeclaration(current)) {
      visitBindingPattern(current.name, shadowed);
      if (current.initializer) visit(current.initializer, shadowed);
      return;
    }

    if (ts.isLabeledStatement(current)) {
      visit(current.statement, shadowed);
      return;
    }

    if (ts.isBreakStatement(current) || ts.isContinueStatement(current)) {
      return;
    }

    if (
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isTypeAssertionExpression(current)
    ) {
      visit(current.expression, shadowed);
      return;
    }

    if (ts.isCallExpression(current) || ts.isNewExpression(current)) {
      visit(current.expression, shadowed);
      if (current.arguments) {
        for (const arg of current.arguments) visit(arg, shadowed);
      }
      return;
    }

    if (ts.isTaggedTemplateExpression(current)) {
      visit(current.tag, shadowed);
      visit(current.template, shadowed);
      return;
    }

    if (ts.isEnumDeclaration(current)) {
      for (const member of current.members) {
        if (member.initializer) visit(member.initializer, shadowed);
      }
      return;
    }

    if (ts.isExportDeclaration(current)) {
      if (!current.moduleSpecifier && current.exportClause && ts.isNamedExports(current.exportClause)) {
        for (const el of current.exportClause.elements) {
          if (el.isTypeOnly) continue;
          const local = el.propertyName ?? el.name;
          if (!shadowed.has(local.text)) out.add(local.text);
        }
      }
      return;
    }

    ts.forEachChild(current, (child) => visit(child, shadowed));
  }

  visit(node, outerShadowed);
  return out;
}

function hasExportModifier(node) {
  return Boolean(node.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword));
}

function stripPluginProperties(sourceFile, targetObj, side) {
  const dropSet = side === 'client' ? SERVER_HOOKS : CLIENT_HOOKS;
  const transformer = (context) => {
    const visit = (node) => {
      if (node === targetObj) {
        const kept = node.properties.filter((prop) => {
          const name = propertyNameOf(prop);
          return !name || !dropSet.has(name);
        });
        return ts.factory.updateObjectLiteralExpression(node, kept);
      }
      return ts.visitEachChild(node, visit, context);
    };
    return (sf) => ts.visitNode(sf, visit);
  };
  return ts.transform(sourceFile, [transformer]).transformed[0];
}

function pruneStatementRefs(statements) {
  const units = [];
  for (let stmtIndex = 0; stmtIndex < statements.length; stmtIndex++) {
    const stmt = statements[stmtIndex];
    if (ts.isImportDeclaration(stmt)) continue;

    const exported = hasExportModifier(stmt);
    if (!exported && (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) && stmt.name) {
      units.push({
        stmtIndex,
        declIndex: -1,
        prunable: true,
        names: new Set([stmt.name.text]),
        refs: collectFreeValueRefs(stmt, new Set([stmt.name.text])),
        node: stmt,
      });
      continue;
    }

    if (!exported && ts.isVariableStatement(stmt)) {
      const decls = stmt.declarationList.declarations;
      for (let declIndex = 0; declIndex < decls.length; declIndex++) {
        const decl = decls[declIndex];
        const names = collectBindingNames(decl.name);
        units.push({
          stmtIndex,
          declIndex,
          prunable: names.size > 0,
          names,
          refs: collectFreeValueRefs(decl, new Set()),
          node: decl,
        });
      }
      continue;
    }

    units.push({
      stmtIndex,
      declIndex: -1,
      prunable: false,
      names: new Set(),
      refs: collectFreeValueRefs(stmt, new Set()),
      node: stmt,
    });
  }

  const active = units.map(() => true);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < units.length; i++) {
      if (!active[i] || !units[i].prunable) continue;
      let used = false;
      for (let j = 0; j < units.length; j++) {
        if (i === j || !active[j]) continue;
        for (const name of units[i].names) {
          if (units[j].refs.has(name)) {
            used = true;
            break;
          }
        }
        if (used) break;
      }
      if (!used) {
        active[i] = false;
        changed = true;
      }
    }
  }

  const referenced = new Set();
  for (let i = 0; i < units.length; i++) {
    if (!active[i]) continue;
    for (const ref of units[i].refs) referenced.add(ref);
  }

  const droppedVarDecls = new Map();
  const droppedStmts = new Set();
  for (let i = 0; i < units.length; i++) {
    if (active[i]) continue;
    const unit = units[i];
    if (unit.declIndex >= 0) {
      let set = droppedVarDecls.get(unit.stmtIndex);
      if (!set) {
        set = new Set();
        droppedVarDecls.set(unit.stmtIndex, set);
      }
      set.add(unit.declIndex);
    } else {
      droppedStmts.add(unit.stmtIndex);
    }
  }

  return { referenced, droppedStmts, droppedVarDecls };
}

function pruneImportDeclaration(stmt, referenced) {
  const clause = stmt.importClause;
  if (!clause || clause.isTypeOnly) return stmt;

  const nextName = clause.name && referenced.has(clause.name.text) ? clause.name : undefined;
  let nextBindings = clause.namedBindings;
  if (nextBindings) {
    if (ts.isNamespaceImport(nextBindings)) {
      if (!referenced.has(nextBindings.name.text)) nextBindings = undefined;
    } else if (ts.isNamedImports(nextBindings)) {
      const keptElements = nextBindings.elements.filter(
        (el) => el.isTypeOnly || referenced.has(el.name.text),
      );
      nextBindings =
        keptElements.length > 0
          ? ts.factory.updateNamedImports(nextBindings, keptElements)
          : undefined;
    }
  }

  if (!nextName && !nextBindings) return undefined;
  if (nextName === clause.name && nextBindings === clause.namedBindings) return stmt;

  const nextClause = ts.factory.updateImportClause(
    clause,
    clause.phaseModifier,
    nextName,
    nextBindings,
  );
  return ts.factory.updateImportDeclaration(
    stmt,
    stmt.modifiers,
    nextClause,
    stmt.moduleSpecifier,
    stmt.attributes,
  );
}

/**
 * 将统一插件源码按目标端（`client` / `server`）裁剪为仅含该端代码的 TypeScript 源码。
 */
export function transformPluginEntry(sourceText, filePath, side) {
  const parsed = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);
  const targetObj = findPluginObjectLiteral(parsed);
  if (!targetObj) return sourceText;

  const stripped = stripPluginProperties(parsed, targetObj, side);
  const { referenced, droppedStmts, droppedVarDecls } = pruneStatementRefs(stripped.statements);

  const nextStatements = [];
  for (let idx = 0; idx < stripped.statements.length; idx++) {
    const stmt = stripped.statements[idx];
    if (ts.isImportDeclaration(stmt)) {
      const nextImport = pruneImportDeclaration(stmt, referenced);
      if (nextImport) nextStatements.push(nextImport);
      continue;
    }
    if (droppedStmts.has(idx)) continue;
    const droppedDecls = droppedVarDecls.get(idx);
    if (droppedDecls && ts.isVariableStatement(stmt)) {
      const keptDecls = stmt.declarationList.declarations.filter((_, dIdx) => !droppedDecls.has(dIdx));
      if (keptDecls.length === 0) continue;
      nextStatements.push(
        ts.factory.updateVariableStatement(
          stmt,
          stmt.modifiers,
          ts.factory.updateVariableDeclarationList(stmt.declarationList, keptDecls),
        ),
      );
      continue;
    }
    nextStatements.push(stmt);
  }

  const nextSourceFile = ts.factory.updateSourceFile(stripped, nextStatements);
  return ts.createPrinter({ newLine: ts.NewLineKind.LineFeed }).printFile(nextSourceFile);
}
