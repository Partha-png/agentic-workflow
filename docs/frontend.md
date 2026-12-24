# Frontend Editor

The active browser application is the top-level `frontend/` package. It is built with React and Vite and uses XYFlow to draw and edit workflow graphs. The main editor logic is in `frontend/src/main.jsx`; visual styles are in `frontend/src/style.css`.

## Editor behavior

The editor provides:

- A canvas for adding, connecting, selecting, and positioning nodes.
- A node palette for manual/webhook triggers, AI tasks, conditions, HTTP requests, and output logging.
- A JSON configuration editor for the selected node.
- Workflow save/open controls and execution results.
- Account registration/login and account-level AI provider settings.

Each node has an ID, type, label, canvas position, and `config` object. Connecting nodes creates graph edges, including named `true`/`false` handles on conditions. The frontend sends this graph to the API when the user saves. Node configuration is part of the saved graph; it is not sent as part of the manual execution input.

## Save and run behavior

Saving creates a workflow or appends an immutable version to an existing workflow. Clicking **Run** sends the manual trigger JSON input to the execute endpoint. The backend queues the latest saved version; the frontend then polls the execution detail endpoint and renders the status, node results, and output logs.

Manual trigger input and node configuration serve different purposes:

- **Manual trigger input** is data for a particular run, such as `{ "email": "I need help with my invoice" }`.
- **Node configuration** is saved with the graph, such as AI categories, a prompt, an HTTP URL, or condition settings.

## Authentication in the browser

The frontend keeps the access JWT in app state and attaches it to protected API requests as a Bearer token. The refresh token is an HttpOnly cookie, so frontend JavaScript does not read its value. The browser sends it to the auth refresh route. If a protected request returns `401`, the shared request helper refreshes the access token and retries that request once. Concurrent refresh attempts share one in-flight request.

## Local development

The Vite server listens on port `5173` and uses the `/api` proxy configured in `frontend/vite.config.js`. In Docker Compose, frontend host source files are not currently bind-mounted into the container, so changes to frontend source require rebuilding the frontend image unless a development source mount is added to the main Compose file. Backend and worker source mounts are documented in [local deployment](deployment.md).
