# {{name}}

The source of truth for what this product is, how it's built and how to run it. Read it before changing the code. When a change makes any part of it wrong, fix that part in the same change. The Behavior section at the end is generated from the flows in `{{flowsDir}}/`, so it's always what the end-to-end tests prove.

## What it is

<!-- TODO: One paragraph: what the product does, and for whom. -->

## Direction

<!-- TODO: Where the product is headed, what makes a change a good one, and what it should never become. -->

## Users and roles

<!-- TODO: Who uses it, and what each role can do. -->

## Architecture

<!-- TODO: The main parts (frontend, API, database, background jobs, third-party services), where each lives in the repo, and how a user action travels through them. -->

## Run it locally

`{{command}}` starts the app at {{url}}. `npx builtwright run` starts it too, when it isn't already running.

<!-- TODO: Anything else it needs: environment variables, a database, seed data, accounts to sign in with. -->

## Conventions

<!-- TODO: Rules every change follows: components and styling, data access, feature flags, naming. -->
