// true when url is base itself or below it: same origin and a path equal to the base path or under
// base path + '/'. A string prefix is not enough: https://sd.example.com.other.tld starts with
// https://sd.example.com and /simple-directory2 with /simple-directory
export const urlUnder = (url: string, base: string) => {
  let urlObj: URL
  let baseObj: URL
  try {
    urlObj = new URL(url)
    baseObj = new URL(base)
  } catch {
    return false
  }
  if (urlObj.origin !== baseObj.origin) return false
  const basePath = baseObj.pathname.replace(/\/+$/, '')
  return basePath === '' || urlObj.pathname === basePath || urlObj.pathname.startsWith(basePath + '/')
}
