# "Wait till 3:30 PM": turning Delhi's winter data into three straight answers on AWS

*Every winter, the data that could help people is already public: shelter occupancy, air monitors, train timetables. It's just scattered across PDFs, dashboards and spreadsheets nobody opens at 11 PM. I built Snowbear to turn it into three answers you can act on.*

**The short version**

- **Blanket Run** puts all 324 of Delhi's night shelters on one map, lets you give warm clothes in three taps, and plans pickups so the coldest shelters are covered first. Two volunteers can never claim the same load.
- **Clear Air** tells parents and coaches when it's clean enough to play, per ground and per group (kids, adults, asthma). Its pick beat the day's average 92% of the time over the last 30 days.
- **Fog Watch** tells you whether a foggy first train will cost you your connection, and shows every step of the maths.

Live app: https://main.d1pq658ujr46al.amplifyapp.com

![Home: your day on one card](readme/home.jpg)

## The problem

Winter brings three worries, and they all land on the same nights.

**Cold nights.** The shelter board publishes how full every night shelter is. But if you have a bag of blankets, the question isn't "how full is shelter 112", it's "where should these go tonight". And if two people drive to the same shelter with the same load, one trip is wasted while another shelter goes short.

**Smog.** Everyone can see today's AQI. Nobody can see *when* it will be clean enough for a child to run around outside, at *this* ground, for *this* child. A city-wide number of 310 doesn't tell a coach whether the 4 PM practice is on.

**Fog.** If you're changing trains, a late first train can quietly cost you the second. Indian Railways has no public live feed, so you're left refreshing and guessing.

### What I built

One app with three features, and a Home card that sums up your day: which shelters still need warm clothes, when to play outside, and whether your train connection is safe. Tap **Listen** and it reads your day aloud.

## Blanket Run: warm clothes where they're needed

![Blanket Run: every night shelter on one map, with tonight's lows](readme/blanket-run.jpg)

Every night shelter goes on one map, synced every 6 hours from the shelter board's own occupancy report, with tonight's low temperature at each one. Tap a shelter and you get its beds, the chance of a free bed tonight (worked out from its recent nights), who runs it and how to reach them.

- **Give** takes three taps and ends with a donation slip, so the shelter's own register matches what arrived.
- **Deliver a load** plans pickups together, using road routes from Amazon Location Service, so the coldest, longest-waiting shelters come first with the least driving.
- **Find a warm bed** shows the nearest shelter with space, filtered for women, families, children and more, with the government helpline 14461 one tap away.

### The hard part: one load, one driver

This is the bug that would hurt real people. Two volunteers open the app at the same moment, both see "10 caps for Jama Masjid", both tap **I'll take it**, and both drive across Delhi in the cold.

A read-then-write check doesn't fix it: both reads say "available". The claim has to be a single conditional write, so the database itself decides who wins. In AppSync that's a JavaScript resolver on DynamoDB:

```js
return {
  operation: 'UpdateItem',
  key: util.dynamodb.toMapValues({ id: ctx.args.bundleId }),
  update: { expression: `SET ${set}`, /* status, claimedBy, claimedAt */ },
  condition: {
    expression: '#status = :available',
    expressionNames: { '#status': 'status' },
    expressionValues: util.dynamodb.toMapValues({ ':available': 'AVAILABLE' }),
  },
};
```

The second claim fails with `ConditionalCheckFailedException`, which the response handler turns into a plain message: *"Someone else already claimed this bundle."* Holds also expire: a Lambda sweeps every 15 minutes and puts undelivered loads back in the pool, so a volunteer who gets stuck doesn't lock a load forever.

## Clear Air: clean air to play in

![Clear Air: "Wait till 3:30 PM" for each saved ground](readme/clear-air.jpg)

Pick who's playing (kids, adults or asthma) and each saved ground gets one line: *"Wait till 3:30 PM."* Tap any hour to watch the smog move across the map, or tap any street to read its air. There's also a five-day outlook, the nearest monitor's last week, and a best-hour report every day at 7 AM and 6 PM.

### The hard part: trust

The forecast on its own (CAMS, via Open-Meteo) can miss by a lot on some evenings when you put it next to the government monitors. A "wait till 3:30" that's wrong is worse than no answer at all.

So every 30 minutes a Lambda checks each ground against the live monitors nearby:

1. **Find the monitors.** Every PM2.5 monitor within 25 km (Delhi has about a hundred), keeping the nearest ones that still report.
2. **Drop the stuck ones.** A sensor showing the exact same value for 6 hours straight is almost certainly frozen. It's left out, and the app says so: *"Left out: …, likely a stuck sensor."*
3. **Correct the model.** Station readings use EPA's NowCast. The model's error at each station is spread to the ground by kriging, and a Kalman filter carries what it has learned into the next hours.
4. **Forecast from the monitor's own history.** For the next 24 hours, it blends in a forecast from the nearest steady monitor's last three days, made by **Chronos-Bolt**, Amazon's pretrained time-series model. It runs in an ARM64 Lambda container, so there's no server to keep warm.

Then I tested it on the last 30 days: 151 mornings across 8 Delhi monitors. The window it picked beat the day's average **92% of the time**.

Every answer has a **How this is worked out** panel showing which monitors were used, how far away they are and how fresh their readings are.

## Fog Watch: trains you won't miss

![Fog Watch: the track coloured by fog, and the chance of making the connection](readme/fog-watch.jpg)

Paste your booking messages and both trains fill in. The PNR and passenger names are not kept. The track is coloured by the fog you'll pass through, and the answer is one line: *"You'll make it, 99%."* If the first train is running 80 minutes late, it flips to *"Likely to miss"* and Plan B is ready: a later train, with its own chance.

### The hard part: there's no live feed

I couldn't find a public live-running API for Indian trains. The timetable comes from the open datameet/railways dataset (CC0). The live part comes from riders:

- Riders on the same train keep each other posted with one tap ("Report 20 min late").
- Your phone can work out the delay from where you are against the timetable.

From there the estimate is built one factor at a time, and every factor is shown with what it adds:

- **The report:** "2 other riders reported 40 min late, 6 min ago": +40
- **Fog:** dense fog near a station means about this long under the fog speed limit of 75 km/h: +18
- **Recovery:** time made back from timetable slack over clear running: −12
- **Unseen running:** stretches nobody has reported on yet widen the range instead of moving it
- **The transfer:** changing platforms at a junction takes a few minutes, longer at big ones

That gives a 10th, 50th and 90th percentile arrival, not a single guess. Every journey is rechecked every 5 minutes, and a web push alert goes out when a connection gets tight.

## Built on AWS

| Piece | What it does in Snowbear |
|---|---|
| AWS Amplify Gen 2 | Hosting with deploys from GitHub, and the whole backend as TypeScript |
| Amazon Cognito | Sign-in |
| AWS AppSync + Amazon DynamoDB | Data, including the conditional-write claims |
| AWS Lambda | Shelter sync (6 h), air checks (30 min), fog checks (5 min), claim sweep, air reports, route planning |
| Amazon EventBridge Scheduler | Runs those jobs on time, including the 7 AM and 6 PM reports in IST |
| Amazon Location Service | Geocoding shelters, road routes for pickups |
| Amazon Polly | Reads your day aloud |
| Amazon Bedrock | |
| Chronos-Bolt | Air forecasts from each monitor's own history, in a Lambda container |
| Amazon CloudWatch + Amazon SNS | An alarm and a dashboard for every background job |

The CloudWatch part was more important than I expected. Background jobs fail quietly: a sync that stops running looks exactly like a quiet night. So every job has three alarms: it failed, it logged errors, or it stopped running at all.

## What it still gets wrong

- **Rider reports need riders.** On a train nobody in the app is on, Fog Watch falls back to the timetable plus fog, and says so. The range is wider.
- **Shelter data is only as fresh as the report.** If the board's report lags, so does the map.
- **Air is checked against monitors, not measured at the ground.** A ground 6 km from the nearest working monitor gets a less certain answer, which is why the distance is always shown.

## What I learned

1. **Show the working.** The "How this is worked out" panels are what make the answers believable.
2. **A conditional write beats any amount of checking.** If two people can tap at once, let the database decide.
3. **Never trust a sensor that never changes.** The stuck-monitor filter fixed more bad answers than any model change.
4. **Alarm on silence, not just errors.** The job that stops running is the one you never hear about.
5. **One straight answer beats a chart.** "Wait till 3:30 PM" gets used, a line graph of PM2.5 doesn't.

## Where this goes

Delhi came first because its shelter, air and rail data are public. Nothing in the three answers is specific to Delhi: give Snowbear a city's shelter list, its air monitors and its rail routes, and it works for any place with chilly winters.

Try it: https://main.d1pq658ujr46al.amplifyapp.com. Open Clear Air, pick "Kids", and see when your nearest ground is clean enough to play.

## Links and sources

- Live app: https://main.d1pq658ujr46al.amplifyapp.com
- Code: https://github.com/rago12bit/snowbear
- Shelter occupancy: Delhi Urban Shelter Improvement Board (DUSIB)
- Air: Open-Meteo (CAMS, CC BY 4.0), OpenAQ monitors, India's National AQI bands
- Fog: Open-Meteo visibility, India Meteorological Department fog bands
- Trains: datameet/railways (CC0)
