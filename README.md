# CareLink Demo

A responsive React demo for doctors, laboratories, and pharmacies.

## Project structure

```text
src/
  App.jsx                 App state and role routing
  main.jsx                React entry point
  styles.css              Shared app styles
  components/
    Shell.jsx             Shared navigation and profile
    Attachments.jsx       Camera, file, cloud-link and attachment UI
    ui.jsx                Reusable UI pieces
  data/
    config.js             Roles, navigation, labels and helpers
    demo.js               Demo data and state reducer
  features/
    AuthFlow.jsx          Role selection and demo sign-in
    Doctor.jsx            Doctor workspace
    Lab.jsx               Laboratory workspace
    Pharmacy.jsx          Pharmacy workspace
```

Each screen is a regular React component. Shared pieces live in `components/`,
demo state and labels live in `data/`, and each role's workflow lives in one
file under `features/`.

## Run locally

```bash
npm install
npm run dev
```

## Build for deployment

```bash
npm run build
```

The deployable static app is generated in `dist/`.

## Demo attachments

Doctors can add camera photos, images, PDFs, or HTTPS cloud share links to lab
requests and prescriptions. Local files remain in browser memory and disappear
when the page is refreshed; cloud links stay at their provider and require the
recipient to have access. This demo does not upload files to a server or provide
clinical data storage. Direct Drive/Dropbox/OneDrive pickers require provider
OAuth configuration and a secure backend before real patient use.

## Vercel

Import the repository with the project root set to the repository root. Vercel uses
the included `vercel.json` to build the Vite app and serve the generated `dist/`
directory.