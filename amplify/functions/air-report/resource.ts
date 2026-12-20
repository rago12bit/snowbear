import { defineFunction, secret } from '@aws-amplify/backend';

export const airReport = defineFunction({
  name: 'air-report',
  // EventBridge Scheduler, on Delhi time: today's best hour at 7 AM, tomorrow's at 6 PM.
  schedule: [
    { cron: '0 7 * * ?', timezone: 'Asia/Kolkata', description: 'Morning air report' },
    { cron: '0 18 * * ?', timezone: 'Asia/Kolkata', description: 'Evening air report' },
  ],
  timeoutSeconds: 60,
  resourceGroupName: 'data',
  environment: {
    VAPID_PRIVATE_KEY: secret('VAPID_PRIVATE_KEY'),
  },
});
