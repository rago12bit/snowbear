import { util } from '@aws-appsync/utils';

// Atomically claim an AVAILABLE bundle. A second claimer gets a clear error
// instead of silently overwriting the first.
export function request(ctx) {
  const now = util.time.nowISO8601();
  const values = { ':claimed': 'CLAIMED', ':who': ctx.identity.sub, ':now': now };
  let set = '#status = :claimed, claimedBy = :who, claimedAt = :now, updatedAt = :now';
  if (ctx.args.needId) {
    set += ', needId = :need';
    values[':need'] = ctx.args.needId;
  }
  if (ctx.args.claimedFor != null) {
    set += ', claimedFor = :for';
    values[':for'] = ctx.args.claimedFor;
  }
  return {
    operation: 'UpdateItem',
    key: util.dynamodb.toMapValues({ id: ctx.args.bundleId }),
    update: {
      expression: `SET ${set}`,
      expressionNames: { '#status': 'status' },
      expressionValues: util.dynamodb.toMapValues(values),
    },
    condition: {
      expression: '#status = :available',
      expressionNames: { '#status': 'status' },
      expressionValues: util.dynamodb.toMapValues({ ':available': 'AVAILABLE' }),
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      util.error('Someone else already claimed this bundle.', 'AlreadyClaimed');
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
