You are writing a Devvit web application that will be executed on Reddit.com.

## Tech Stack

- **Frontend**: Phaser, Vite
- **Backend**: Node.js v22 serverless environment (Devvit), Hono
- **Communication**: JSON routes under `/api`. Shared parsers in `/src/shared` validate every request and response

## Layout & Architecture

- `/src/server`: **Backend Code**. This runs in a secure, serverless environment.
  - `app.ts`: Builds the `/api` routes from injected dependencies, so tests and the local demo run the same code.
  - `routes/`: Larger route groups (remix, friend challenge, menu, telemetry).
  - `core/`: Storage logic (completions, rankings, runs, community board, schedule).
  - `index.ts`: Main server entry point. Wires Devvit Redis, Reddit and context into `app.ts`.
  - `demo.ts`: Local preview server backed by `core/memory-store.ts`.
  - Access `redis`, `reddit`, and `context` here via `@devvit/web/server`.
- `/src/client`: **Frontend Code**. This is executed inside of an iFrame on reddit.com
  - To add an entrypoint, create a HTML file and add to the mapping inside of `devvit.json`
  - Entrypoints:
    - `game.html`: The Phaser game (Expanded View, and the default inline post).
    - `splash.html`: The feed card (Inline View). This will be shown in the reddit.com feed. Please keep it fast and keep heavy dependencies inside of `game.html`
    - `callback.html`: The standalone Rescue Rabbit showcase.
- `/src/shared`: **Shared Code**. Code to share between the client and server

## Frontend

### Rules

- Instead of `window.location` or `window.assign`, use `navigateTo` from `@devvit/web/client`

### Limitations

- `window.alert`: Use `showToast` or `showForm` from `@devvit/web/client`
- File downloads: Use clipboard API with `showToast` to confirm
- Geolocation, camera, microphone, and notifications web APIs: No alternatives
- Inline script tags inside of `html` files: Use a script tag and separate js/ts file

## Commands

- `npm run test:types`: Check typescript types
- `npm run lint`: Check the linter
- `npm run test:unit`: Run the unit tests (`node --experimental-strip-types --test tests/my-file.test.ts` for one file)
- `npm run test:browser`: Build and run the Playwright suite
- `npm run check`: Unit tests, types, lint and build together

## Code Style

- Prefer type aliases over interfaces when writing typescript
- Prefer named exports over default exports
- Never cast typescript types

## Global Rules

- You may find code that references blocks or `@devvit/public-api` while building a feature. Do NOT use this code as this project is configured to use Devvit web only.
- Whenever you add an endpoint for a new menu item action, ensure that you've added the corresponding mapping to `devvit.json` so that it is properly registered

Docs: https://developers.reddit.com/docs/llms.txt.
