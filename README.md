<p align="center">
  <img src="docs/readme/logo.svg" width="110" alt="Snowbear logo, a polar bear face">
</p>

<h1 align="center">Snowbear</h1>

<p align="center"><b>Made for everyone getting through chilly winters.</b><br>
Warm clothes where they're needed, clean air to play in, and trains you won't miss.</p>

<p align="center"><a href="https://main.d1pq658ujr46al.amplifyapp.com"><b>Open the live app ❄</b></a></p>

<p align="center"><img src="docs/readme/demo.gif" width="840" alt="Snowbear in use: the Home card, the shelter map, the Clear Air answer and a train connection flipping to Plan B"></p>

<p align="center"><a href="https://youtu.be/QlEx6SWb_IM"><img src="docs/readme/video.jpg" width="560" alt="Watch the 3-minute demo of Snowbear"></a></p>

## What it does

- **Blanket Run.** Every night shelter on one map, with tonight's low. Give warm clothes in three taps, deliver a load on a planned route, or find the nearest free bed (helpline 14461 one tap away).
- **Clear Air.** Pick who's playing (kids, adults or asthma) and get one straight answer per ground: *"Wait till 3:30 PM."*
- **Fog Watch.** Paste your ticket messages and see if a foggy first train will cost you the second: *"You'll make it, 99%"*, with Plan B ready if it won't.
- **Home.** One card sums up your day, and **Listen** reads it aloud.
- **Install it.** Add it to your home screen like an app. The shelter list and the trains you've opened still load with no signal.
- **Private.** Ticket numbers, names and fares are never stored, and your trips are visible only to you.

<table>
  <tr>
    <td width="50%"><img src="docs/readme/home.jpg" alt="Home: your day on one card"><p align="center"><b>Home:</b> your day on one card</p></td>
    <td width="50%"><img src="docs/readme/blanket-run.jpg" alt="Blanket Run: shelters that need warm clothes tonight"><p align="center"><b>Blanket Run:</b> who's short tonight</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/readme/clear-air.jpg" alt="Clear Air: wait till 3:30 PM"><p align="center"><b>Clear Air:</b> when it's clean enough to play</p></td>
    <td width="50%"><img src="docs/readme/fog-watch.jpg" alt="Fog Watch: you'll make it"><p align="center"><b>Fog Watch:</b> will you make your connection</p></td>
  </tr>
</table>

## Try it in 60 seconds

1. Open the [live app](https://main.d1pq658ujr46al.amplifyapp.com) and sign up with any email.
2. **Blanket Run:** tap a shelter on the map to see its beds, the chance of a free bed tonight and who runs it.
3. **Clear Air:** tap any street to read its air, or add a ground and pick *Kids* for a straight answer.
4. **Fog Watch:** add a journey (paste a ticket message or pick two trains), then set the first train late and watch the answer flip to Plan B.

## In numbers

| Figure | Value |
|---|---|
| Night shelters on one map | **324** |
| Drivers per load | **1**, every time (one locked write) |
| Clear Air picks that beat the day's average | **92%** of 151 mornings |
| PM2.5 at the picked hour vs the day's average | **26% lower** |
| Train journeys rechecked | every **5 min** |
| Background checks a day | **438** |
| Automated tests | **98**, all passing |

```mermaid
---
config:
  xyChart:
    width: 760
    height: 300
    chartOrientation: horizontal
    showDataLabel: true
  themeVariables:
    xyChart:
      plotColorPalette: "#2da44e"
---
xychart-beta
  title "Clear Air over 151 mornings: PM2.5 in the hour picked (lower is cleaner)"
  x-axis ["Day's average", "Yesterday's cleanest hours", "Snowbear's pick", "Best in hindsight"]
  y-axis "PM2.5 (µg/m³)" 0 --> 120
  bar [106, 85, 78, 68]
```

```mermaid
---
config:
  xyChart:
    width: 760
    height: 320
    chartOrientation: horizontal
    showDataLabel: false
  themeVariables:
    xyChart:
      plotColorPalette: "#2da44e"
---
xychart-beta
  title "Background checks a day (438 in all)"
  x-axis ["Fog check", "Claim sweep", "Air check", "Shelter sync", "Air report"]
  y-axis "Runs a day" 0 --> 300
  bar [288, 96, 48, 4, 2]
```

## How it works

<p align="center"><img src="docs/readme/architecture.svg" width="100%" alt="Architecture: the React app on AWS Amplify Hosting talks to Amazon Cognito, AWS AppSync with Amazon DynamoDB, Amazon Location Service, and Lambda functions using Amazon Polly and Amazon Location routes"></p>

<p align="center"><img src="docs/readme/background-jobs.svg" width="100%" alt="Background jobs: Amazon EventBridge Scheduler runs fog check, air report, air check, claim sweep and shelter sync; they use web push, Chronos-Bolt and Amazon Location, write to Amazon DynamoDB, and are watched by Amazon CloudWatch alarms that email through Amazon SNS"></p>

- **One load, one driver.** Every claim is a single conditional write in DynamoDB, so exactly one volunteer can win it.
- **Air you can trust.** Every 30 minutes each ground's forecast is checked against the nearest live monitors, stuck sensors are dropped, and Chronos-Bolt forecasts from each monitor's own last three days.
- **Trains without a live feed.** Riders on the same train keep each other posted, and every step of the delay maths is shown.
- **Tested.** 98 automated tests (`npm test`), a click-through of every main flow (`npm run smoke`), and alarms on every background job.

## Built on AWS

AWS Amplify (Gen 2) · Amazon Cognito · AWS AppSync · Amazon DynamoDB · AWS Lambda · Amazon EventBridge Scheduler · Amazon Location Service · Amazon Polly · Amazon Bedrock · Chronos-Bolt · Amazon CloudWatch · Amazon SNS

## Run it

```bash
npm ci
npx ampx sandbox     # deploys the backend to your AWS account
npm run dev          # add VITE_MAP_KEY (an Amazon Location API key) to .env.local
```

**Data:** DUSIB shelter occupancy · Open-Meteo (CAMS air quality, visibility) · OpenAQ monitors · datameet/railways timetables (CC0) · IMD fog bands · India's National AQI.

<p align="center"><img src="docs/readme/polar-scene.jpg" width="840" alt="Polar bears, a snowman and an igloo on the ice"></p>

<p align="center">Wishing everyone happy holidays and a comfortable winter season. ❄<br><br>
<b>Raghav Gupta</b><br>Team Snowbear</p>
