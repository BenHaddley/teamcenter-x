import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authRouter } from './routes/auth.js';
import { itemsRouter } from './routes/items.js';
import { homeRouter } from './routes/home.js';
import { datasetsRouter } from './routes/datasets.js';
import { workflowsRouter } from './routes/workflows.js';
import { changesRouter } from './routes/changes.js';
import { requirementsRouter } from './routes/requirements.js';
import { schedulesRouter } from './routes/schedules.js';
import { adminRouter } from './routes/admin.js';
import { qualityRouter } from './routes/quality.js';
import { fmeaRouter } from './routes/fmea.js';
import { complianceRouter } from './routes/compliance.js';
import { mbomRouter } from './routes/mbom.js';
import { modelDerivativesRouter } from './routes/model-derivatives.js';
import { suppliersRouter } from './routes/suppliers.js';
import { costingRouter } from './routes/costing.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

export const app = express();

app.use(express.json());
app.use('/vendor/three', express.static(path.join(__dirname, '..', 'node_modules', 'three')));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api/auth', authRouter);
app.use('/api/items', itemsRouter);
app.use('/api/home', homeRouter);
app.use('/api', datasetsRouter);
app.use('/api', modelDerivativesRouter);
app.use('/api/workflows', workflowsRouter);
app.use('/api/changes', changesRouter);
app.use('/api/requirements', requirementsRouter);
app.use('/api/schedules', schedulesRouter);
app.use('/api/admin', adminRouter);
app.use('/api/quality', qualityRouter);
app.use('/api/fmea', fmeaRouter);
app.use('/api/compliance', complianceRouter);
app.use('/api', mbomRouter);
app.use('/api', suppliersRouter);
app.use('/api', costingRouter);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'internal error' });
});

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => console.log(`Teamcenter X recreation listening on http://localhost:${PORT}`));
}
