import { util } from '@aws-appsync/utils';

// The volunteer holding a claim says they're still on it: the hold starts again.
export function request(ctx) {
  const now = util.time.nowISO8601();
  return {
    operation: 'UpdateItem',
    key: util.dynamodb.toMapValues({ id: ctx.args.bundleId }),
    update: {
      expression: 'SET claimedAt = :now, updatedAt = :now',
      expressionValues: util.dynamodb.toMapValues({ ':now': now }),
    },
    condition: {
      expression: '#status = :claimed AND claimedBy = :me',
      expressionNames: { '#status': 'status' },
      expressionValues: util.dynamodb.toMapValues({ ':claimed': 'CLAIMED', ':me': ctx.identity.sub }),
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      util.error('You are no longer holding this bundle.', 'NotClaimant');
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
