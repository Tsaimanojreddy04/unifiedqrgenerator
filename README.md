# UnifiedQR

A colorful QR creation and scanning studio built with Node.js, Express, MongoDB, and a responsive browser frontend.

## What it can do

- Create QR codes for text, web links, images, and videos
- Choose static or dynamic QR behavior and customize QR colors
- Upload images and videos (up to 10 MB) to create shareable QR links
- Download QR codes as PNG images
- Read QR codes from a live camera or an uploaded image
- Track scan activity for dynamic codes
- Sign in and manage your own QR gallery

Media files are stored in MongoDB with their QR record. MongoDB's 16 MB document limit is why media uploads are capped at 10 MB.

## Run locally

```powershell
npm install
npm start
```

Open `http://localhost:3000`. To use persistent storage, copy `.env.example` to `.env` and set `MONGO_URI` and a private `JWT_SECRET`. Without MongoDB, the app uses temporary in-memory storage, which clears when the server restarts.

## Deploy separately: Render API + Vercel frontend

1. Push this project to a GitHub repository.
2. Create a MongoDB Atlas database and database user. Allow connections from Render in Atlas Network Access and copy the MongoDB connection string.
3. In Render, choose **New → Blueprint**, connect the GitHub repository, and let Render read `render.yaml`.
4. In the Render service's environment settings, enter the Atlas URI for `MONGO_URI` and the Render service URL (for example `https://your-service-name.onrender.com`) for `PUBLIC_URL`. The blueprint generates `JWT_SECRET`.
5. In Vercel, import the same GitHub repository. Keep the project root as the root directory; `vercel.json` publishes `public/` and routes the reader and share pages to the frontend.
6. In Vercel's environment settings, set `API_BASE` to the Render service URL (for example `https://your-service-name.onrender.com`), then deploy. The frontend fetches this setting through the `/api/config` function and sends API and media requests to Render.
7. Keep `PUBLIC_URL` set to the Render URL: dynamic QR links then open the share page served by Render, while Vercel hosts the main frontend.

Use MongoDB for a deployed instance: the in-memory fallback is intended only for local demos and does not persist data. Keep `JWT_SECRET` private and use HTTPS so camera scanning and sign-in work securely.
