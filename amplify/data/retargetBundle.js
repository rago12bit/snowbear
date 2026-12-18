import { util } from '@aws-appsync/utils';

// Point a claimed bundle at a different shelter request, keeping the claim, so
// a volunteer can reroute mid-way when the original request is withdrawn or met.
export function request(ctx) {
  const now = util.time.nowISO8601();
  return {
    operation: 'UpdateItem',
    key: util.dynamodb.toMapValues({ id: ctx.args.bundleId }),
    update: {
      expression: 'SET needId = :need, claimedFor = :for, updatedAt = :now',
      expressionValues: util.dynamodb.toMapValues({ ':need': ctx.args.needId, ':for': ctx.args.claimedFor ?? null, ':now': now }),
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
      util.error('You are not holding this bundle.', 'NotClaimant');
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
