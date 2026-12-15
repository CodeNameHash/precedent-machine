import route from '../../../storylines/lib/server/ordinary-analysis-job-route.js';

export const config = { api: { bodyParser: { sizeLimit: '2kb' } } };

export default route.createOrdinaryAnalysisJobHandler();
