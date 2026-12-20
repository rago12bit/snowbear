import { a, defineData, type ClientSchema } from '@aws-amplify/backend';
import { fogCheck } from '../functions/fog-check/resource';
import { airSync } from '../functions/air-sync/resource';
import { shelterSync } from '../functions/shelter-sync/resource';
import { assistant } from '../functions/assistant/resource';
import { roads } from '../functions/roads/resource';
import { claimSweep } from '../functions/claim-sweep/resource';
import { ops } from '../functions/ops/resource';
import { airReport } from '../functions/air-report/resource';

const schema = a
  .schema({
    // ---------- Fog: two-leg train connections ----------
    Leg: a.customType({
      trainNo: a.string().required(),
      from: a.string().required(),
      to: a.string().required(),
      scheduledDep: a.datetime().required(),
      scheduledArr: a.datetime().required(),
      delayMin: a.integer(),
      delayUpdatedAt: a.datetime(),
    }),
    Alternative: a.customType({
      trainNo: a.string().required(),
      scheduledDep: a.datetime().required(),
      delayMin: a.integer(),
    }),
    RiskLevel: a.enum(['safe', 'tight', 'missed']),
    Trip: a
      .model({
        label: a.string(),
        first: a.ref('Leg').required(),
        /** The connecting train; empty for a direct train. */
        second: a.ref('Leg'),
        transferMin: a.integer(),
        alternatives: a.ref('Alternative').array(),
        active: a.boolean().default(true),
        lastLevel: a.ref('RiskLevel'),
        lastMessage: a.string(),
        checkedAt: a.datetime(),
        /** FogPoint[] from shared/forecast.ts, refreshed hourly */
        fogForecast: a.json(),
        fogCheckedAt: a.datetime(),
        /** AlertMemory from shared/fog.ts: what the rider was last told, so alerts don't repeat. */
        alertMemory: a.json(),
        // Declared so updates made by background jobs carry it and reach the owner's live subscription.
        owner: a.string(),
      })
      .authorization((allow) => [allow.owner()]),

    // ---------- Delay reports shared between riders on the same train ----------
    // One per rider per train: `rider` is a hash of both, so a new report
    // replaces the rider's last and reports can't be linked across trains.
    // Anyone signed in reads train, minutes and time; only the rider sees whose it is.
    DelayReport: a
      .model({
        trainNo: a.string().required(),
        delayMin: a.integer().required(),
        reportedAt: a.datetime().required(),
        rider: a.string().required(),
        /** Worked out from the rider's phone on the train, checked against the route. */
        onboard: a.boolean(),
        owner: a.string().authorization((allow) => [allow.owner().to(['read', 'delete'])]),
      })
      .secondaryIndexes((index) => [index('trainNo').sortKeys(['reportedAt']).queryField('delayReportsByTrain')])
      .authorization((allow) => [allow.owner(), allow.authenticated().to(['read'])]),

    // ---------- Alerts shown in-app, created by background checks ----------
    Alert: a
      .model({
        source: a.enum(['fog', 'air', 'relief']),
        title: a.string().required(),
        body: a.string(),
        refId: a.id(),
        read: a.boolean().default(false),
        // Declared so background jobs can address an alert to a trip's owner.
        owner: a.string(),
      })
      .authorization((allow) => [allow.owner()]),

    // ---------- DUSIB's night shelters, refreshed by shelter-sync ----------
    ShelterReport: a
      .model({
        /** ShelterReport from shared/dusib.ts, as JSON. */
        report: a.json().required(),
        reportUpdated: a.string(),
        built: a.string(),
      })
      .authorization((allow) => [allow.authenticated().to(['read'])]),

    // Every night each shelter has been seen, by date: DUSIB's report shows a
    // week, the shelter job keeps the rest. One record per shelter.
    ShelterHistory: a
      .model({
        code: a.string().required(),
        /** { "YYYY-MM-DD": guests } */
        nights: a.json().required(),
        first: a.string(),
        last: a.string(),
      })
      .identifier(['code'])
      .authorization((allow) => [allow.authenticated().to(['read'])]),

    // ---------- Devices that asked for push notifications ----------
    PushSub: a
      .model({
        endpoint: a.string().required(),
        p256dh: a.string().required(),
        auth: a.string().required(),
        /** Browser and platform, so a list of devices reads sensibly. */
        device: a.string(),
        owner: a.string(),
      })
      .authorization((allow) => [allow.owner()]),

    // ---------- Air: outdoor spots during smog ----------
    Ground: a
      .model({
        name: a.string().required(),
        lat: a.float().required(),
        lon: a.float().required(),
        /** GroundAssessment from shared/air.ts */
        latest: a.json(),
        /** Cleanest hours of day (IST) from recent history */
        cleanestHours: a.json(),
        /** Raw station readings used for the latest assessment */
        readings: a.json(),
        /** AirForecast from shared/forecast.ts */
        forecast: a.json(),
        latestAt: a.datetime(),
        /** AirAlertMemory from shared/airAlert.ts: the window last announced, so alerts don't repeat. */
        alertMemory: a.json(),
        owner: a.string(),
      })
      .authorization((allow) => [allow.owner()]),

    // ---------- Relief: warm clothing drives ----------
    ItemKind: a.enum(['blanket', 'jacket', 'sweater', 'socks', 'cap', 'mattress', 'durrie', 'other']),
    CollectionPoint: a
      .model({
        name: a.string().required(),
        lat: a.float().required(),
        lon: a.float().required(),
        contact: a.string(),
        /** When people can drop clothes off: DriveHours from shared/drives.ts. */
        hours: a.json(),
      })
      .authorization((allow) => [allow.authenticated().to(['read']), allow.owner()]),
    Shelter: a
      .model({
        name: a.string().required(),
        lat: a.float().required(),
        lon: a.float().required(),
        contact: a.string(),
      })
      .authorization((allow) => [allow.authenticated().to(['read']), allow.owner()]),
    Need: a
      .model({
        shelterId: a.id().required(),
        kind: a.ref('ItemKind').required(),
        quantity: a.integer().required(),
        fulfilled: a.integer().default(0),
        /** Who the clothes are for: adult, child or women. Empty: any. */
        size: a.string(),
      })
      .authorization((allow) => [allow.authenticated().to(['read']), allow.owner()]),
    Bundle: a
      .model({
        pointId: a.id().required(),
        kind: a.ref('ItemKind').required(),
        quantity: a.integer().required(),
        status: a.enum(['AVAILABLE', 'CLAIMED', 'DELIVERED']),
        claimedBy: a.string(),
        claimedAt: a.datetime(),
        /** The shelter need this pickup is for, when claimed from a suggestion. */
        needId: a.id(),
        /** How many of these the shelter still needed when the bundle was claimed for it. */
        claimedFor: a.integer(),
        /** The number on the shelter's donation slip, when the giver noted it. */
        slip: a.string(),
      })
      .authorization((allow) => [allow.authenticated().to(['read']), allow.owner()]),

    // On-demand runs of the background checks, for the "check now" buttons.
    checkTrips: a
      .query()
      .returns(a.boolean())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(fogCheck)),
    refreshAir: a
      .query()
      .returns(a.boolean())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(airSync)),
    // An air monitor's last 7 days, averaged per day (MonitorWeek from shared/history.ts).
    monitorWeek: a
      .query()
      .arguments({ stationId: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(airSync)),

    // Ask Snowbear: a question answered from facts the app has worked out
    // (Fact[] from shared/assistant.ts, as JSON), worded by a model and checked.
    // Open to the sample day through the API key; inputs are capped in the handler.
    ask: a
      .query()
      .arguments({ question: a.string().required(), facts: a.json().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated(), allow.publicApiKey()])
      .handler(a.handler.function(assistant)),
    // Text read out by Amazon Polly, as base64 MP3.
    speak: a
      .query()
      .arguments({ text: a.string().required(), lang: a.string() })
      .returns(a.string())
      .authorization((allow) => [allow.authenticated(), allow.publicApiKey()])
      .handler(a.handler.function(assistant)),

    // Driving routes with traffic from Amazon Location, for up to 12 pairs
    // ({ id, from: {lat, lon}, to: {lat, lon} }[] as JSON). Returns { [id]: Road }.
    roads: a
      .query()
      .arguments({ pairs: a.json().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated(), allow.publicApiKey()])
      .handler(a.handler.function(roads)),

    // What the background jobs did in the last day (OpsReport from shared/ops.ts),
    // from CloudWatch and the tables. Counts only; open to the sample day.
    ops: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.authenticated(), allow.publicApiKey()])
      .handler(a.handler.function(ops)),

    // Claims go through a conditional write so two volunteers can't take the same bundle.
    claimBundle: a
      .mutation()
      .arguments({ bundleId: a.id().required(), needId: a.id(), claimedFor: a.integer() })
      .returns(a.ref('Bundle'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.custom({ dataSource: a.ref('Bundle'), entry: './claimBundle.js' })),
    releaseBundle: a
      .mutation()
      .arguments({ bundleId: a.id().required(), delivered: a.boolean(), slip: a.string() })
      .returns(a.ref('Bundle'))
      .authorization((allow) => [allow.authenticated()])
      // Delivering also counts the bundle toward the shelter need it was claimed for.
      .handler([
        a.handler.custom({ dataSource: a.ref('Bundle'), entry: './releaseBundle.js' }),
        a.handler.custom({ dataSource: a.ref('Need'), entry: './fulfilNeed.js' }),
      ]),
    // The volunteer holding a claim is still on it: hold it again from now.
    holdBundle: a
      .mutation()
      .arguments({ bundleId: a.id().required() })
      .returns(a.ref('Bundle'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.custom({ dataSource: a.ref('Bundle'), entry: './holdBundle.js' })),
    retargetBundle: a
      .mutation()
      .arguments({ bundleId: a.id().required(), needId: a.id().required(), claimedFor: a.integer() })
      .returns(a.ref('Bundle'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.custom({ dataSource: a.ref('Bundle'), entry: './retargetBundle.js' })),
  })
  .authorization((allow) => [
    allow.resource(fogCheck),
    allow.resource(airSync),
    allow.resource(shelterSync),
    allow.resource(claimSweep),
    allow.resource(airReport).to(['query', 'mutate']),
    allow.resource(ops).to(['query']),
  ]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
    // Only for the sample day's questions and read-outs; nothing else allows it.
    apiKeyAuthorizationMode: { expiresInDays: 60 },
  },
});
