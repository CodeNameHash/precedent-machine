const {createHostedQuestionHandler}=require('../../../storylines/lib/server/hosted-combined-question-api');
const {hostedQuestionRuntime}=require('../../../storylines/lib/server/hosted-combined-question-runtime');
export default createHostedQuestionHandler({runtimeProvider:hostedQuestionRuntime});
export const config={api:{bodyParser:{sizeLimit:'4kb'}}};
