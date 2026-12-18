import { util, runtime } from '@aws-appsync/utils';

// Second step of releaseBundle: when a bundle claimed for a need is delivered,
// add its quantity to that need's fulfilled count.
export function request(ctx) {
  const bundle = ctx.prev.result;
  if (!ctx.args.delivered || !bundle || !bundle.needId) {
    runtime.earlyReturn(bundle);
  }
  return {
    operation: 'UpdateItem',
    key: util.dynamodb.toMapValues({ id: bundle.needId }),
    update: {
      expression: 'ADD fulfilled :q SET updatedAt = :now',
      expressionValues: util.dynamodb.toMapValues({ ':q': bundle.quantity, ':now': util.time.nowISO8601() }),
    },
    condition: { expression: 'attribute_exists(id)' },
  };
}

export function response(ctx) {
  // A deleted need shouldn't undo a real delivery; just return the bundle.
  if (ctx.error && ctx.error.type !== 'DynamoDB:ConditionalCheckFailedException') {
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.prev.result;
}
