import route from '../../../storylines/lib/server/ordinary-analysis-worker-health-route.js';

export const config = { api: { bodyParser: false } };

export default route.createOrdinaryAnalysisWorkerHealthHandler();
