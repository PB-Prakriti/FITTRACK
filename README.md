# FITTRACK

A responsive fitness dashboard foundation built with React, Vite, JavaScript, Tailwind CSS, React Router and Lucide React.

## Run locally

1. Install Node.js 20.19+ (or 22.12+).
2. In this folder, run `npm install`.
3. Run `npm run dev` and open the local URL Vite prints.
4. Run `npm run build` to create a production build.

## Stage 1 structure

- `src/components/Layout.jsx` — shared responsive shell, sidebar, top bar, and heading components.
- `src/pages/` — dashboard and section pages.
- `src/lib/supabase.js` — reserved integration boundary for future Supabase auth/data setup.
- `src/styles.css` — responsive design system and component styles.

The dashboard deliberately shows neutral empty states for activity and nutrition data. Authentication and shared access for two people will be added with the Supabase integration in a later stage.
