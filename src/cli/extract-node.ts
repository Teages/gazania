import type { ExtractSystem } from '../extract/compiler/types'
/**
 * Node.js filesystem for `extract()`.
 *
 * The `extract` core is environment-agnostic and requires the caller to
 * inject a filesystem; import this entry in Node.js runtimes to get one:
 *
 * ```ts
 * import { extract } from 'gazania/extract'
 * import { nodeFileSystem } from 'gazania/extract/node'
 *
 * await extract({ dir: 'src', tsconfig: 'tsconfig.json', hash, fs: nodeFileSystem })
 * ```
 */
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { matchFiles } from './match-files'
import { isRootedPath, normalizePath } from './match-patterns'

/**
 * Synchronous Node.js filesystem implementing the `ExtractFS` contract
 * (plus the optional `resolvePath` / `getCurrentDirectory` /
 * `directoryExists` / `getDirectories` members drivers may use).
 */
export const nodeFileSystem: ExtractSystem = {
  readFile: (path) => {
    try {
      return readFileSync(path, 'utf8')
    }
    catch (e) {
      if (e instanceof Error) {
        return undefined
      }
      throw e
    }
  },
  fileExists: (path) => {
    try {
      return statSync(path).isFile()
    }
    catch {
      return false
    }
  },
  readDirectory: (path, extensions, excludes, includes, depth) => {
    // Compiler-faithful matching (glob includes/excludes, depth, extensions)
    // matching TypeScript's directory-scanning semantics.
    return matchFiles({
      path,
      extensions,
      excludes,
      includes,
      depth,
      currentDirectory: process.cwd(),
      caseSensitive: !process.platform.startsWith('win32'),
      getEntries: (dir) => {
        try {
          const files: string[] = []
          const directories: string[] = []
          for (const entry of readdirSync(dir, { withFileTypes: true })) {
            // Symlinks are classified through the target, like ts.sys does.
            // Skip broken/inaccessible symlinks without discarding sibling entries.
            let isFile = entry.isFile()
            let isDirectory = entry.isDirectory()
            if (entry.isSymbolicLink()) {
              try {
                const targetPath = dir.endsWith('/')
                  ? `${dir}${entry.name}`
                  : `${dir}/${entry.name}`
                const target = statSync(targetPath)
                isFile = target.isFile()
                isDirectory = target.isDirectory()
              }
              catch {
                continue
              }
            }
            if (isFile) {
              files.push(entry.name)
            }
            else if (isDirectory) {
              directories.push(entry.name)
            }
          }
          return { files, directories }
        }
        catch (e) {
          if (e instanceof Error) {
            return { files: [], directories: [] }
          }
          throw e
        }
      },
      realpath: (dir) => {
        try {
          return realpathSync(dir)
        }
        catch (e) {
          if (e instanceof Error) {
            return dir
          }
          throw e
        }
      },
    })
  },
  resolvePath: path => (isRootedPath(path)
    ? normalizePath(path)
    : normalizePath(resolve(process.cwd(), path))),
  getCurrentDirectory: () => normalizePath(process.cwd()),
  directoryExists: (path) => {
    try {
      return statSync(path).isDirectory()
    }
    catch {
      return false
    }
  },
  getDirectories: (path) => {
    try {
      return readdirSync(path, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => (path.endsWith('/')
          ? `${path}${entry.name}`
          : `${path}/${entry.name}`))
    }
    catch (e) {
      if (e instanceof Error) {
        return []
      }
      throw e
    }
  },
}
