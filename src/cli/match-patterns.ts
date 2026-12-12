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
  return match === '?' ? '[^/]' : `\\${match}`
}

/** Collapse `.`/`..` segments the way the compiler's `normalizePath` does. */
export function normalizePath(path: string): string {
  const slashes = path.replace(/\\/g, '/')
  const isAbsolute = slashes.startsWith('/')
  const out: string[] = []
  for (const segment of slashes.split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..' && out.length > 0 && out[out.length - 1] !== '..') {
      out.pop()
      continue
    }
    out.push(segment)
  }
  return (isAbsolute ? '/' : '') + out.join('/')
}

/** Absolutize `path` against `currentDirectory` (already-absolute passes through). */
export function combineAbsolute(currentDirectory: string, path: string): string {
  return path.startsWith('/') ? normalizePath(path) : normalizePath(`${currentDirectory}/${path}`)
}

/** Resolve `spec` against `basePath` into normalized absolute components. */
function getNormalizedPathComponents(spec: string, basePath: string): string[] {
  const absolute = combineAbsolute(basePath, spec)
  const components: string[] = []
  for (const segment of absolute.split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..' && components.length > 0 && components[components.length - 1] !== '..') {
      components.pop()
      continue
    }
    components.push(segment)
  }
  // The compiler's root component is the filesystem root ('/'), and
  // getSubPatternFromSpec strips its trailing separator — an empty string.
  return ['', ...components]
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
  return patterns.length > 0 ? patterns : undefined
}
