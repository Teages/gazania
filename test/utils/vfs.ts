import type { ExtractSystem } from '../../src/extract/compiler/types'
import { nodeFileSystem } from '../../src/cli/extract-node'

function globBase(pattern: string): string {
  return pattern.replace(/\/?\*\*.*$/, '').replace(/\/?\*$/, '')
}

function matchesPattern(filePath: string, pattern: string): boolean {
  const nestedDir = /^\*\*\/([^/*?]+)(?:\/\*\*)?$/.exec(pattern)
  if (nestedDir) {
    return filePath.split('/').includes(nestedDir[1]!)
  }
  const base = globBase(pattern)
  if (!base) {
    return true
  }
  return filePath === base || filePath.startsWith(`${base}/`)
}

/**
 * Create a virtual filesystem backed by an in-memory file map.
 *
 * The returned object satisfies `ExtractSystem` and provides
 * `directoryExists` / `getDirectories` for the native compiler driver.
 */
export function createVFS(files: Record<string, string>): ExtractSystem {
  const fileMap = new Map(Object.entries(files))

  const dirSet = new Set<string>()
  for (const filePath of fileMap.keys()) {
    const parts = filePath.split('/')
    for (let i = 1; i < parts.length; i++) {
      dirSet.add(parts.slice(0, i).join('/'))
    }
  }

  return {
    readFile: (path: string) => fileMap.get(path),
    fileExists: (path: string) => fileMap.has(path),
    readDirectory: (
      path: string,
      extensions?: readonly string[],
      excludes?: readonly string[] | undefined,
      includes?: readonly string[] | undefined,
      depth?: number,
    ): string[] => {
      const prefix = path.endsWith('/')
        ? path
        : `${path}/`
      return [
        ...fileMap.keys(),
      ].filter((f) => {
        if (!f.startsWith(prefix)) {
          return false
        }

        const relative = f.substring(prefix.length)

        if (depth !== undefined && depth >= 0) {
          const segments = relative.split('/').length - 1
          if (segments > depth) {
            return false
          }
        }

        if (excludes?.length) {
          for (const pattern of excludes) {
            if (matchesPattern(f, pattern) || matchesPattern(relative, pattern)) {
              return false
            }
          }
        }

        if (includes?.length) {
          const included = includes.some(pattern => matchesPattern(f, pattern) || matchesPattern(relative, pattern))
          if (!included) {
            return false
          }
        }

        if (extensions?.length) {
          return extensions.some(ext => f.endsWith(ext))
        }
        return true
      })
    },
    directoryExists: (dir: string) => dirSet.has(dir),
    getDirectories: (dir: string) => {
      const prefix = dir.endsWith('/')
        ? dir
        : `${dir}/`
      const result = new Set<string>()
      for (const d of dirSet) {
        if (!d.startsWith(prefix)) {
          continue
        }
        const rest = d.substring(prefix.length)
        const firstPart = rest.split('/')[0]
        if (firstPart) {
          result.add(firstPart)
        }
      }
      return [...result]
    },
  }
}

/**
 * Create an `ExtractSystem` layered on top of `nodeFileSystem`:
 * virtual files take priority; anything not in the map falls through
 * to the real filesystem.
 *
 * This lets tests inject fixture files while still resolving
 * real modules (e.g. `gazania` -> `src/index.ts` via `paths`).
 */
export function createTestingSystem(
  virtualFiles: Record<string, string>,
): ExtractSystem {
  const vfs = createVFS(virtualFiles)

  return {
    ...nodeFileSystem,
    readFile: (path: string) => vfs.readFile(path) ?? nodeFileSystem.readFile(path),
    fileExists: (path: string) => (vfs.fileExists?.(path) ?? false) || (nodeFileSystem.fileExists?.(path) ?? false),
    readDirectory: (
      path: string,
      extensions?: readonly string[],
      excludes?: readonly string[] | undefined,
      includes?: readonly string[] | undefined,
      depth?: number,
    ): string[] => {
      const virtual = vfs.readDirectory(path, extensions, excludes, includes, depth)
      const real = nodeFileSystem.readDirectory(path, extensions, excludes, includes, depth)
      return [
        ...new Set([
          ...virtual,
          ...real,
        ]),
      ]
    },
    directoryExists: (dir: string) =>
      (vfs.directoryExists?.(dir) ?? false) || (nodeFileSystem.directoryExists?.(dir) ?? false),
    getDirectories: (dir: string) => {
      const virtual = vfs.getDirectories?.(dir) ?? []
      const real = nodeFileSystem.getDirectories?.(dir) ?? []
      return [
        ...new Set([
          ...virtual,
          ...real,
        ]),
      ]
    },
  }
}
