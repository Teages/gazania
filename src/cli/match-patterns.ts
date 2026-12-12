/**
 * Wildcard spec → anchored regex translation, ported from the TypeScript
 * compiler's wildcard matcher (the engine behind `ts.System.readDirectory`
 * and tsconfig include/exclude resolution).
 *
 * `ExtractFS.readDirectory` documents `ts.System.readDirectory` as its
 * contract; this module supplies the compiler-faithful glob semantics —
 * per-usage wildcard fragments, implicit globs on extension-less specs, and
 * common-package-folder exclusions inside wildcard expansion.
 */

export type WildcardUsage = 'files' | 'directories' | 'exclude'

interface WildcardMatcher {
  singleAsteriskRegexFragment: string
  doubleAsteriskRegexFragment: string
}

const reservedCharacterPattern = /[^\w\s/]/g
const commonPackageFolders = ['node_modules', 'bower_components', 'jspm_packages']
const implicitExcludePathRegexPattern = `(?!(?:${commonPackageFolders.join('|')})(?:/|$))`

const filesMatcher: WildcardMatcher = {
  // `*` matches a whole segment, but a dot needs a non-empty prefix — so
  // `*.ts` does not match `.ts` or `.min.js` files.
  singleAsteriskRegexFragment: '(?:[^./]|(?:\\.(?!min\\.js$))?)*',
  // `**` matches nested segments, never dot-prefixed ones (`.git`, …).
  doubleAsteriskRegexFragment: `(?:/${implicitExcludePathRegexPattern}[^/.][^/]*)*?`,
}

const directoriesMatcher: WildcardMatcher = {
  singleAsteriskRegexFragment: '[^/]*',
  doubleAsteriskRegexFragment: `(?:/${implicitExcludePathRegexPattern}[^/.][^/]*)*?`,
}

const excludeMatcher: WildcardMatcher = {
  singleAsteriskRegexFragment: '[^/]*',
  // Excludes may cut anywhere in the tree, including common package folders.
  doubleAsteriskRegexFragment: '(?:/.+?)?',
}

function matcherFor(usage: WildcardUsage): WildcardMatcher {
  switch (usage) {
    case 'files':
      return filesMatcher
    case 'directories':
      return directoriesMatcher
    case 'exclude':
      return excludeMatcher
  }
}

function replaceWildcardCharacter(match: string, singleAsteriskRegexFragment: string): string {
  if (match === '*') {
    return singleAsteriskRegexFragment
  }
  return match === '?'
    ? '[^/]'
    : `\\${match}`
}

/** Return the normalized root prefix (`'/'`, `'C:/'`, `'//server/share/'`, or `''`). */
export function getRootPrefix(slashesPath: string): string {
  if (slashesPath.startsWith('//')) {
    // UNC path: //server/share/... (require a non-empty server segment;
    // multi-slash POSIX paths like `//` or `///a/b` collapse to `'/'`).
    const uncMatch = /^\/\/([^/]+)(?:\/([^/]+))?(?:\/|$)/.exec(slashesPath)
    if (uncMatch) {
      const server = uncMatch[1]!
      const share = uncMatch[2]
      return share
        ? `//${server}/${share}/`
        : `//${server}/`
    }
    return '/'
  }
  if (/^[a-z]:(?:\/|$)/i.test(slashesPath)) {
    return `${slashesPath.slice(0, 2)}/`
  }
  if (slashesPath.startsWith('/')) {
    return '/'
  }
  return ''
}

/** Whether `path` is POSIX-absolute, Windows drive-absolute, or UNC-rooted. */
export function isRootedPath(path: string): boolean {
  return getRootPrefix(path.replace(/\\/g, '/')).length > 0
}

/** Collapse `.`/`..` segments the way the compiler's `normalizePath` does. */
export function normalizePath(path: string): string {
  const slashes = path.replace(/\\/g, '/')
  const root = getRootPrefix(slashes)
  const rest = root.length > 0
    ? slashes.slice(Math.min(root.length, slashes.length))
    : slashes
  const out: string[] = []
  for (const segment of rest.split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..' && out.length > 0 && out[out.length - 1] !== '..') {
      out.pop()
      continue
    }
    if (segment === '..' && root.length > 0) {
      continue
    }
    out.push(segment)
  }
  return root + out.join('/')
}

/** Absolutize `path` against `currentDirectory` (already-absolute passes through). */
export function combineAbsolute(currentDirectory: string, path: string): string {
  if (isRootedPath(path)) {
    return normalizePath(path)
  }
  const base = normalizePath(currentDirectory)
  return normalizePath(base.endsWith('/')
    ? `${base}${path}`
    : `${base}/${path}`)
}

/** Resolve `spec` against `basePath` into normalized absolute components. */
function getNormalizedPathComponents(spec: string, basePath: string): string[] {
  const absolute = combineAbsolute(basePath, spec)
  const root = getRootPrefix(absolute)
  const rest = absolute.slice(root.length)
  const components: string[] = []
  for (const segment of rest.split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..' && components.length > 0 && components[components.length - 1] !== '..') {
      components.pop()
      continue
    }
    components.push(segment)
  }
  // Root component without its trailing separator (`''` for `'/'`, `'C:'` for
  // `'C:/'`, `'//server/share'` for `'//server/share/'`).
  const rootComponent = root.endsWith('/')
    ? root.slice(0, -1)
    : root
  return [rootComponent, ...components]
}

function lastComponent(components: readonly string[]): string {
  return components[components.length - 1] ?? ''
}

/** A component without wildcard characters implicitly globs a whole subtree. */
function isImplicitGlob(lastPathComponent: string): boolean {
  return !/[.*?]/.test(lastPathComponent)
}

function getSubPatternFromSpec(spec: string, basePath: string, usage: WildcardUsage): string | undefined {
  const matcher = matcherFor(usage)
  const replace = (match: string) => replaceWildcardCharacter(match, matcher.singleAsteriskRegexFragment)
  let subpattern = ''
  let hasWrittenComponent = false
  const components = getNormalizedPathComponents(spec, basePath)
  const last = lastComponent(components)
  // `src/**` includes nothing on its own in the compiler's semantics.
  if (usage !== 'exclude' && last === '**') {
    return undefined
  }
  if (isImplicitGlob(last)) {
    components.push('**', '*')
  }
  let optionalCount = 0
  for (let component of components) {
    if (component === '**') {
      subpattern += matcher.doubleAsteriskRegexFragment
    }
    else {
      if (usage === 'directories') {
        subpattern += '(?:'
        optionalCount++
      }
      if (hasWrittenComponent) {
        subpattern += '/'
      }
      if (usage !== 'exclude') {
        let componentPattern = ''
        if (component.charCodeAt(0) === 42) {
          componentPattern += `(?:[^./]${matcher.singleAsteriskRegexFragment})?`
          component = component.slice(1)
        }
        else if (component.charCodeAt(0) === 63) {
          componentPattern += '[^./]'
          component = component.slice(1)
        }
        componentPattern += component.replace(reservedCharacterPattern, replace)
        // Keep common package folders out of wildcard expansion.
        if (componentPattern !== component) {
          subpattern += implicitExcludePathRegexPattern
        }
        subpattern += componentPattern
      }
      else {
        subpattern += component.replace(reservedCharacterPattern, replace)
      }
    }
    hasWrittenComponent = true
  }
  while (optionalCount > 0) {
    subpattern += ')?'
    optionalCount--
  }
  return subpattern
}

/**
 * Bare subpatterns (unanchored) for each spec, or `undefined` when no spec
 * produces a pattern. Callers anchor them: `^${pattern}$` for file and
 * directory names, plus `(?:$|/)` for exclude prefixes.
 */
export function getRegularExpressionsForWildcards(specs: readonly string[] | undefined, basePath: string, usage: WildcardUsage): string[] | undefined {
  if (specs === undefined || specs.length === 0) {
    return undefined
  }
  const patterns = specs
    .filter(spec => !!spec)
    .map(spec => getSubPatternFromSpec(spec, basePath, usage))
    .filter((pattern): pattern is string => pattern !== undefined)
  return patterns.length > 0
    ? patterns
    : undefined
}
