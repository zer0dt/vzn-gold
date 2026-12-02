// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./.sst/platform/config.d.ts" />
export default $config({
  app(input) {
    return {
      name: "vzn-gold",
      removal: input?.stage === "production" ? "retain" : "remove",
      protect: ["production"].includes(input?.stage),
      home: "aws",
      providers: {
        aws: {
          profile:
            input.stage === "production"
              ? "hodlocker-production"
              : "hodlocker-dev",
        },
      },
    };
  },
  async run() {
    const bucket = new sst.aws.Bucket("vzn-gold-bucket", {
      access: "public",
    });

    new sst.aws.Nextjs("vzn-gold", {
      domain: {
        name: "vzn.gold",
        redirects: ["www.vzn.gold"],
        dns: sst.aws.dns({
          zone: "Z08585102GY3J5D6ZMWWV",
          override: true,
        }),
      },
      environment: {
        ONESAT_STACK_URL: "https://sweeping-poorly-kiwi.ngrok-free.app",
      },
      link: [bucket],

      // Mint requests are latency-sensitive enough that a cold start is user-visible.
      warm: 2
    });
  },
});
