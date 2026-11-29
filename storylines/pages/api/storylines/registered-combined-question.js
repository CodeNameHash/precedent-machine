const {createHostedQuestionHandler}=require('../../../lib/server/hosted-combined-question-api');
const {hostedQuestionRuntime}=require('../../../lib/server/hosted-combined-question-runtime');
export default createHostedQuestionHandler({runtimeProvider:hostedQuestionRuntime});
export const config={api:{bodyParser:{sizeLimit:'4kb'}}};
