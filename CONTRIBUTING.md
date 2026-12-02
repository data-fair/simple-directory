# Contribution guidelines

## Development environment

This project uses the following stack : Mongo, Express, VueJS, NodeJS. The code is written in TypeScript; use an
editor that runs the project's ESLint config (`npm run lint`).

Switch to the appropriate nodejs version (`.nvmrc`):

    nvm use

Install dependencies:

    npm ci

Start the dev environment, optionally with some optional containers (`events`, `saml-provider`, `ldap-admin`):

    npm run dev
    npm run dev -- --profile events

`npm run dev` copies `dev/default.env` to `.env` the first time (fixed ports 6050-6069; `.env` overrides them and
is never overwritten), builds the types and the UI once, starts the containers, then the api, the ui and the mock
OIDC servers in the terminal. Ctrl+C stops them, `npm run stop-dev-deps` stops the containers. The dev server is at
`http://localhost:6050/simple-directory/`, the process logs in `dev/logs/`. `npm run dev-deps` starts only the
containers; `npm run dev:api`, `dev:ui` and `dev:mock-oidc` run one process each, with the variables of `.env`
exported.

## Docker image

Test building the docker image:

```
docker build --progress=plain -t sd-dev .
// don't expect the following line to work fully, it will be missing service dependencies, etc.
```

## Working with Git Worktrees

A second checkout of the repository needs its own env file and compose project: see "Another env file, another
compose project" in AGENTS.md.

## Git quality checks

This project uses [husky](https://typicode.github.io/husky/) and [commitlint](https://commitlint.js.org/) to ensure
quality of commits: the pre-commit hook runs `npm run lint`, the commit-msg hook checks the conventional commit
format, and the pre-push hook runs a light test gate (`dev/pre-push.sh`, see AGENTS.md).

## Design

The application applies the material design recommendations and uses vue and vuetify

## Work on LDAP storage

Set `storage.type` to `'ldap'` in `api/config/development.cjs` (or `STORAGE_TYPE=ldap` in `.env`) to use LDAP
storage.

Start the dev environment with the `ldap-admin` profile (`npm run dev -- --profile ldap-admin`), open
`https://localhost:<LDAP_ADMIN_PORT>` (6062 in `dev/default.env`) and login using "cn=admin,dc=example,dc=org" and
"admin".

Add a test user:

```
apt-get install ldap-utils
ldapadd -x -H ldap://localhost:6061 -W -D "cn=admin,dc=example,dc=org" -f dev/resources/ldap-user.ldif
```
