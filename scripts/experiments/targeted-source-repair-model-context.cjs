'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');

function buildRepairModelContext(request){
  assert.equal(request.purpose,'targeted-source-meaning-repair');
  const ids=new Set(request.allowed_targets.map(target=>target.structural_group_id));
  const outputs=request.original_output.group_outputs.filter(group=>ids.has(group.structural_group_id));
  const groups=request.source_request.groups.filter(group=>ids.has(group.structural_group.structural_group_id));
  assert.equal(outputs.length,ids.size,'REPAIR_CONTEXT_TARGET_GROUP_MISSING');
  assert.deepEqual(groups.map(group=>group.structural_group.structural_group_id),outputs.map(group=>group.structural_group_id),
    'REPAIR_CONTEXT_GROUP_ORDER_CHANGED');
  return {...structuredClone(request),
    model_input_scope:'TARGET_GROUPS_WITH_ORIGINAL_EARLIER_SOURCE_CONTEXT',
    original_output:{group_outputs:structuredClone(outputs)},
    source_request:{...structuredClone(request.source_request),groups:structuredClone(groups)}};
}

function verifyRepairModelContext({request,reservation,model_request_bytes,compact_context=false}){
  if(!compact_context){
    assert.equal(reservation.model_request_sha256,undefined,'Compact repair must be explicitly selected');
    assert.equal(reservation.model_input_scope,undefined,'Unexpected repair model scope');
    return null;
  }
  assert(Buffer.isBuffer(model_request_bytes),'Repair model input is required');
  const expected=buildRepairModelContext(request),actual=JSON.parse(model_request_bytes);
  assert.deepEqual(actual,expected,'Repair model context changed');
  assert.equal(createHash('sha256').update(model_request_bytes).digest('hex'),reservation.model_request_sha256,'Repair model input hash changed');
  assert.equal(reservation.model_input_scope,expected.model_input_scope,'Repair model scope changed');
  return actual;
}

module.exports={buildRepairModelContext,verifyRepairModelContext};
