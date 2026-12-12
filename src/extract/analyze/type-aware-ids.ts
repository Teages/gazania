import type { CompilerProgram, ExtractChecker, ExtractNode, ExtractSourceFile, ExtractSyntaxKinds, ExtractType } from '../compiler/types'

function hasGazaniaMarker(
  checker: ExtractChecker,
  type: ExtractType,
): boolean {
  return !!checker.getPropertyOfType(type, '~isGazania')
}

/**
 * Walk a TS SourceFile and collect identifier names whose type carries
 * the ~isGazania marker. Uses the TypeChecker — no string matching.
 * Node kinds come from the active driver's SyntaxKind; structure is read
 * primarily through traversal, with direct `name`/`initializer` access on
 * variable declarations when exposed by the node view.
 */
export function collectBuilderNamesByType(
  syntax: ExtractSyntaxKinds,
  checker: ExtractChecker,
  sourceFile: ExtractSourceFile,
): { builderNames: string[], namespace: string | undefined } {
  const builderNames = new Set<string>()
  let namespace: string | undefined

  function visit(node: ExtractNode): void {
    if (node.kind === syntax.ImportDeclaration) {
      let clause: ExtractNode | undefined
      let moduleSpecifier: ExtractNode | undefined
      node.forEachChild((child) => {
        if (child.kind === syntax.ImportClause) {
          clause = child
        }
        else if (child.kind === syntax.StringLiteral) {
          moduleSpecifier = child
        }
      })
      if (clause) {
        clause.forEachChild((binding) => {
          if (binding.kind === syntax.NamespaceImport) {
            binding.forEachChild((id) => {
              if (id.kind === syntax.Identifier) {
                detectNamespace(moduleSpecifier, id.text ?? '')
              }
            })
          }
          else if (binding.kind === syntax.NamedImports) {
            binding.forEachChild((element) => {
              if (element.kind === syntax.ImportSpecifier) {
                // Children of `a as b` are [a, b]; the local name is the last
                // identifier.
                let nameNode: ExtractNode | undefined
                element.forEachChild((id) => {
                  if (id.kind === syntax.Identifier) {
                    nameNode = id
                  }
                })
                if (nameNode) {
                  detectImportSpecifier(nameNode)
                }
              }
            })
          }
        })
      }
      return
    }

    if (node.kind === syntax.VariableDeclaration) {
      detectVariableDeclaration(node)
    }

    node.forEachChild(visit)
  }

  function detectImportSpecifier(nameNode: ExtractNode): void {
    const name = nameNode.text
    if (name === undefined) {
      return
    }
    const type = checker.getTypeAtLocation(nameNode)
    if (hasGazaniaMarker(checker, type)) {
      builderNames.add(name)
    }
  }

  function detectNamespace(
    moduleSpecifier: ExtractNode | undefined,
    namespaceName: string,
  ): void {
    if (!moduleSpecifier || moduleSpecifier.kind !== syntax.StringLiteral) {
      return
    }

    const moduleSymbol = checker.getSymbolAtLocation(moduleSpecifier)
    if (!moduleSymbol) {
      return
    }

    const exports = checker.getExportsOfModule(moduleSymbol)
    for (const exp of exports) {
      if (hasGazaniaMarker(checker, checker.getTypeOfSymbol(exp))) {
        namespace = namespaceName
        break
      }
    }
  }

  function detectVariableDeclaration(node: ExtractNode): void {
    // Prefer direct `name` / `initializer` properties so explicit type
    // annotations (`const client: CustomType = gazania`) do not shadow the
    // initializer during child traversal.
    let nameNode: ExtractNode | undefined = node.name
    let initializer: ExtractNode | undefined = node.initializer
    if (nameNode === undefined) {
      node.forEachChild((child) => {
        if (!nameNode) {
          nameNode = child
        }
        else if (!initializer) {
          initializer = child
        }
      })
    }
    const name = nameNode?.text
    if (nameNode === undefined || name === undefined) {
      return
    }
    const type = initializer
      ? checker.getTypeAtLocation(initializer)
      : checker.getTypeAtLocation(nameNode)
    if (hasGazaniaMarker(checker, type)) {
      builderNames.add(name)
    }
  }

  sourceFile.forEachChild(visit)
  return {
    builderNames: Array.from(builderNames),
    namespace,
  }
}

export function collectBuilderNamesForFile(
  program: CompilerProgram,
  filePath: string,
): { builderNames: string[], namespace: string | undefined } {
  const sourceFile = program.getSourceFile(filePath)
  if (!sourceFile) {
    return { builderNames: [], namespace: undefined }
  }
  return collectBuilderNamesByType(program.syntax, program.checker, sourceFile)
}
