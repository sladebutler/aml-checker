import express from 'express';
import multer from 'multer';
import { analyseHandler } from './analyse';

const app = express();
const PORT = parseInt(process.env.PORT ?? '3000', 10);

const upload = multer({ storage: multer.memoryStorage() });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// upload.any() captures files[entity_id][] fields for all entities
app.post('/v1/analyse', upload.any(), analyseHandler);

app.listen(PORT, () => {
  console.log(`AML Checker proxy listening on port ${PORT}`);
});
