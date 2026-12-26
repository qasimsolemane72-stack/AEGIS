# Contributing to AEGIS

Thank you for your interest in contributing to **AEGIS**!

## Getting Started

1. Fork the repository and create a branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Install dependencies for both the backend and frontend:
   ```bash
   npm run install:all
   ```
3. Copy the environment template and configure local settings:
   ```bash
   cp server/.env.example server/.env
   ```

## Running Checks Locally

Before opening a pull request, verify that server tests and the client production build succeed:

```bash
npm test
npm run build
```

If you have a local MongoDB instance running, you can also verify database seeding and end-to-end flows:

```bash
npm run seed
npm run dev:server
# In a separate terminal:
npm run start:client
```

## Code & Commit Guidelines

- Keep backend changes modular (`config/`, `middleware/`, `models/`, `routes/`).
- Do not commit `.env` files, API keys, credentials, or `client/build/` artifacts.
- Escape any user-supplied search input before constructing regular expressions or database queries.
- Write concise, descriptive commit messages (e.g., `feat: add pagination validation on scans`, `fix: escape regex in findings search`).
- Update `README.md` or tests when adding endpoints, environment variables, or configuration options.

## Pull Request Process

1. Ensure CI checks pass (`Server Unit & API Tests` and `Client Production Build`).
2. Fill out the pull request template with a clear summary of changes and verification steps.
3. Keep pull requests focused on a single concern for easier review.
