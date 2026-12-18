import { a, defineData, type ClientSchema } from '@aws-amplify/backend';
import { fogCheck } from '../functions/fog-check/resource';
import { airSync } from '../functions/air-sync/resource';
import { recipeAgent } from '../functions/recipe-agent/resource';
import { recipeStart } from '../functions/recipe-start/resource';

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
        // Declared so updates made by background jobs carry it and reach the owner's live subscription.
        owner: a.string(),
      })
      .authorization((allow) => [allow.owner()]),

    // ---------- Alerts shown in-app, created by background checks ----------
    Alert: a
      .model({
        source: a.enum(['fog', 'air', 'relief', 'kitchen']),
        title: a.string().required(),
        body: a.string(),
        refId: a.id(),
        read: a.boolean().default(false),
        // Declared so background jobs can address an alert to a trip's owner.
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
        owner: a.string(),
      })
      .authorization((allow) => [allow.owner()]),

    // ---------- Kitchen: spoken recipes ----------
    Recipe: a
      .model({
        title: a.string().required(),
        cook: a.string(),
        status: a.enum(['UPLOADING', 'TRANSCRIBING', 'STRUCTURING', 'READY', 'FAILED']),
        videoKey: a.string(),
        /** StructuredRecipe from shared/recipe.ts */
        recipe: a.json(),
        /** What the cook said, typed, dictated or transcribed */
        transcript: a.string(),
        error: a.string(),
        owner: a.string(),
      })
      .authorization((allow) => [allow.owner()]),

    // ---------- Relief: warm clothing drives ----------
    ItemKind: a.enum(['blanket', 'jacket', 'sweater', 'socks', 'cap', 'other']),
    CollectionPoint: a
      .model({
        name: a.string().required(),
        lat: a.float().required(),
        lon: a.float().required(),
        contact: a.string(),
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

    // Claims go through a conditional write so two volunteers can't take the same bundle.
    claimBundle: a
      .mutation()
      .arguments({ bundleId: a.id().required(), needId: a.id() })
      .returns(a.ref('Bundle'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.custom({ dataSource: a.ref('Bundle'), entry: './claimBundle.js' })),
    releaseBundle: a
      .mutation()
      .arguments({ bundleId: a.id().required(), delivered: a.boolean() })
      .returns(a.ref('Bundle'))
      .authorization((allow) => [allow.authenticated()])
      // Delivering also counts the bundle toward the shelter need it was claimed for.
      .handler([
        a.handler.custom({ dataSource: a.ref('Bundle'), entry: './releaseBundle.js' }),
        a.handler.custom({ dataSource: a.ref('Need'), entry: './fulfilNeed.js' }),
      ]),

    // Starts work on a recipe: transcribes the upload, or structures text the
    // user typed or dictated. Failures mark the recipe FAILED and reach the app.
    startRecipe: a
      .mutation()
      .arguments({ recipeId: a.id().required(), transcript: a.string() })
      .returns(a.boolean())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(recipeStart)),
  })
  .authorization((allow) => [
    allow.resource(fogCheck),
    allow.resource(airSync),
    allow.resource(recipeAgent),
    allow.resource(recipeStart),
  ]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: { defaultAuthorizationMode: 'userPool' },
});
