/** Where releases live. Change these two values (and build.publish in package.json) to move the project. */
export const RELEASE_REPO = { owner: 'X1ZERO', repo: 'squidgit' }
export const repoUrl = () => `https://github.com/${RELEASE_REPO.owner}/${RELEASE_REPO.repo}`
