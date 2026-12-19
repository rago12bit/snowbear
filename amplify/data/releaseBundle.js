import { util } from '@aws-appsync/utils';

// Only the volunteer holding the claim can hand it back or mark it delivered.
export function request(ctx) {
  const delivered = ctx.args.delivered === true;
  const now = util.time.nowISO8601();
  // The donation slip's number, when the volunteer noted it.
  const slip = delivered && ctx.args.slip ? `${ctx.args.slip}`.slice(0, 40) : null;
  return {
    operation: 'UpdateItem',
    key: util.dynamodb.toMapValues({ id: ctx.args.bundleId }),
    update: delivered
      ? {
          expression: slip ? 'SET #status = :next, updatedAt = :now, slip = :slip' : 'SET #status = :next, updatedAt = :now',
          expressionNames: { '#status': 'status' },
          expressionValues: util.dynamodb.toMapValues(slip ? { ':next': 'DELIVERED', ':now': now, ':slip': slip } : { ':next': 'DELIVERED', ':now': now }),
        }
      : {
          expression: 'SET #status = :next, updatedAt = :now REMOVE claimedBy, claimedAt, needId',
          expressionNames: { '#status': 'status' },
          expressionValues: util.dynamodb.toMapValues({ ':next': 'AVAILABLE', ':now': now }),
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
