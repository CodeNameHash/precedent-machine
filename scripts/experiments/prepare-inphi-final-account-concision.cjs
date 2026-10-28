'use strict';

const {prepareAndSaveFixedInphiAccountConcision}=require('./assemble-inphi-reviewed-connected-reading.cjs');

if(require.main===module){
  if(process.argv.length!==2)throw Error('INPHI_FINAL_ACCOUNT_CONCISION_ARGUMENTS_INVALID');
  prepareAndSaveFixedInphiAccountConcision().then(value=>process.stdout.write(JSON.stringify(value)+'\n'))
    .catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});
}

module.exports={prepareAndSaveFixedInphiAccountConcision};
