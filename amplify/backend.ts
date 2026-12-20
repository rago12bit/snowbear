import { defineBackend } from '@aws-amplify/backend';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Architecture, CfnFunction, DockerImageCode, DockerImageFunction } from 'aws-cdk-lib/aws-lambda';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import { fileURLToPath } from 'node:url';
import { Alarm, AlarmStatusWidget, ComparisonOperator, Dashboard, GraphWidget, TextWidget, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { FilterPattern, LogGroup, MetricFilter, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { fogCheck } from './functions/fog-check/resource';
import { airSync } from './functions/air-sync/resource';
import { shelterSync } from './functions/shelter-sync/resource';
import { assistant } from './functions/assistant/resource';
import { roads } from './functions/roads/resource';
import { claimSweep } from './functions/claim-sweep/resource';
import { ops as opsFn } from './functions/ops/resource';
import { airReport } from './functions/air-report/resource';

const backend = defineBackend({ auth, data, fogCheck, airSync, shelterSync, assistant, roads, claimSweep, ops: opsFn, airReport });

// Road times on the Blanket Run come from Amazon Location's routes.
backend.roads.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['geo-routes:CalculateRoutes'],
    resources: [`arn:aws:geo-routes:${Stack.of(backend.roads.resources.lambda).region}::provider/default`],
  }),
);

// Ask Snowbear words answers with Claude on Bedrock and reads them out with Polly.
const assistantLambda = backend.assistant.resources.lambda;
assistantLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel'],
    resources: [
      `arn:aws:bedrock:${Stack.of(assistantLambda).region}:${Stack.of(assistantLambda).account}:inference-profile/us.anthropic.claude-haiku-5-5`,
      // The US profile can route to the model in any US region.
      'arn:aws:bedrock:*::foundation-model/anthropic.claude-haiku-5-5',
    ],
  }),
);
assistantLambda.addToRolePolicy(new PolicyStatement({ actions: ['polly:SynthesizeSpeech'], resources: ['*'] }));

// The shelter job looks up shelters DUSIB gives no place for with Amazon Location Service.
const shelterLambda = backend.shelterSync.resources.lambda;
shelterLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['geo-places:Geocode'],
    resources: [`arn:aws:geo-places:${Stack.of(shelterLambda).region}::provider/default`],
  }),
);

// Chronos-Bolt forecasts each ground's nearest air monitor from its last three
// days; the air job blends that into the model's forecast. A container image
// built with the model's weights; it sits in the air job's own stack.
const airLambda = backend.airSync.resources.lambda;
const chronos = new DockerImageFunction(Stack.of(airLambda), 'AirChronos', {
  code: DockerImageCode.fromImageAsset(fileURLToPath(new URL('./functions/air-chronos', import.meta.url)), { platform: Platform.LINUX_ARM64 }),
  architecture: Architecture.ARM_64,
  memorySize: 512,
  timeout: Duration.seconds(30),
  description: 'PM2.5 at an air monitor for the next 24 h, from its last 72 h (Chronos-Bolt Tiny)',
});
chronos.grantInvoke(airLambda);
backend.airSync.addEnvironment('CHRONOS_FUNCTION', chronos.functionName);

// The "Behind Snowbear" panel reads each function's runs from CloudWatch.
backend.ops.addEnvironment(
  'FUNCTIONS',
  Stack.of(airLambda).toJsonString({
    'fog-check': backend.fogCheck.resources.lambda.functionName,
    'air-sync': airLambda.functionName,
    'shelter-sync': backend.shelterSync.resources.lambda.functionName,
    'claim-sweep': backend.claimSweep.resources.lambda.functionName,
    'air-report': backend.airReport.resources.lambda.functionName,
    chronos: chronos.functionName,
    assistant: assistantLambda.functionName,
    roads: backend.roads.resources.lambda.functionName,
  }),
);
backend.ops.resources.lambda.addToRolePolicy(new PolicyStatement({ actions: ['cloudwatch:GetMetricData'], resources: ['*'] }));

// ---------- Alarms on the background jobs ----------
//
// For each job: a run that fails, errors it logs (the jobs carry on past a
// bad ground, train or shelter and log it, which Lambda's own error count
// never sees), and a job that has stopped running at all. Alarms go to one
// topic; subscribe an email or phone to it to hear about them.
const ops = Stack.of(airLambda);
const alarms = new Topic(ops, 'JobAlarms', { displayName: 'Snowbear background jobs' });
const NS = 'Snowbear/Jobs';
const jobs: { name: string; fn: IFunction; everyMin: number; loggedErrorsPerHour: number }[] = [
  { name: 'fog-check', fn: backend.fogCheck.resources.lambda, everyMin: 5, loggedErrorsPerHour: 6 },
  { name: 'air-sync', fn: airLambda, everyMin: 30, loggedErrorsPerHour: 4 },
  { name: 'shelter-sync', fn: backend.shelterSync.resources.lambda, everyMin: 360, loggedErrorsPerHour: 3 },
  { name: 'claim-sweep', fn: backend.claimSweep.resources.lambda, everyMin: 15, loggedErrorsPerHour: 3 },
  { name: 'air-report', fn: backend.airReport.resources.lambda, everyMin: 780, loggedErrorsPerHour: 3 },
];
const alarmList: Alarm[] = [];
const widgets: GraphWidget[] = [];
for (const job of jobs) {
  // Each job logs to a group made with it, so the error filter has something to
  // attach to on a fresh deployment, before the job has ever run.
  const logGroup = new LogGroup(ops, `${job.name}-log-group`, { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY });
  (job.fn.node.defaultChild as CfnFunction).loggingConfig = { logGroup: logGroup.logGroupName, logFormat: 'Text' };
  const logged = new MetricFilter(ops, `${job.name}-logged-errors`, {
    logGroup,
    filterPattern: FilterPattern.anyTerm('ERROR'),
    metricNamespace: NS,
    metricName: `${job.name}-logged-errors`,
    metricValue: '1',
    defaultValue: 0,
  }).metric({ statistic: 'Sum', period: Duration.hours(1) });
  // Long enough to hold two scheduled runs, at least an hour.
  const window = Duration.minutes(Math.max(60, job.everyMin * 2));
  alarmList.push(
    new Alarm(ops, `${job.name}-failed`, {
      alarmName: `snowbear ${job.name}: a run failed`,
      metric: job.fn.metricErrors({ period: Duration.hours(1), statistic: 'Sum' }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }),
    new Alarm(ops, `${job.name}-logging-errors`, {
      alarmName: `snowbear ${job.name}: logging errors`,
      metric: logged,
      threshold: job.loggedErrorsPerHour,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }),
    new Alarm(ops, `${job.name}-stopped`, {
      alarmName: `snowbear ${job.name}: not running`,
      metric: job.fn.metricInvocations({ period: window, statistic: 'Sum' }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.LESS_THAN_THRESHOLD,
      treatMissingData: TreatMissingData.BREACHING,
    }),
  );
  widgets.push(
    new GraphWidget({
      title: job.name,
      width: 8,
      left: [job.fn.metricInvocations({ period: Duration.minutes(30), statistic: 'Sum', label: 'runs' })],
      right: [job.fn.metricErrors({ period: Duration.minutes(30), statistic: 'Sum', label: 'failed runs' }), logged.with({ period: Duration.minutes(30), label: 'logged errors' })],
    }),
  );
}
alarmList.push(
  new Alarm(ops, 'air-chronos-failed', {
    alarmName: 'snowbear air-chronos: forecasts failing',
    metric: chronos.metricErrors({ period: Duration.hours(1), statistic: 'Sum' }),
    threshold: 1,
    evaluationPeriods: 1,
    comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    treatMissingData: TreatMissingData.NOT_BREACHING,
  }),
);
alarmList.forEach((a) => a.addAlarmAction(new SnsAction(alarms)));

new Dashboard(ops, 'JobsDashboard', {
  // One per deployment: the hosted branch, or the developer sandbox.
  dashboardName: `snowbear-jobs-${process.env.AWS_BRANCH ?? 'sandbox'}`,
  widgets: [
    [new TextWidget({ markdown: '## Snowbear background jobs\nFog check every 5 min, air every 30 min, night shelters every 6 h, lapsed pickups every 15 min, the air report at 7 AM and 6 PM IST; the air job asks Chronos-Bolt for each monitor.', width: 24, height: 2 })],
    [new AlarmStatusWidget({ title: 'Alarms', alarms: alarmList, width: 24, height: 4 })],
    widgets,
    [
      new GraphWidget({
        title: 'How long each run takes (ms)',
        width: 12,
        left: jobs.map((j) => j.fn.metricDuration({ period: Duration.minutes(30), statistic: 'Average', label: j.name })),
      }),
      new GraphWidget({
        title: 'air-chronos: forecasts and time per call',
        width: 12,
        left: [chronos.metricInvocations({ period: Duration.minutes(30), statistic: 'Sum', label: 'forecasts' })],
        right: [chronos.metricDuration({ period: Duration.minutes(30), statistic: 'Average', label: 'ms' })],
      }),
    ],
  ],
});
