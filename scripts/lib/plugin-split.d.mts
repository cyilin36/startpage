import type ts from 'typescript';

export function findPluginObjectLiteral(
  sourceFile: ts.SourceFile,
): ts.ObjectLiteralExpression | undefined;

export function inspectPluginSource(
  sourceText: string,
  filePath?: string,
): { found: boolean; hasClient: boolean; hasServer: boolean };

export function transformPluginEntry(
  sourceText: string,
  filePath: string,
  side: 'client' | 'server',
): string;
