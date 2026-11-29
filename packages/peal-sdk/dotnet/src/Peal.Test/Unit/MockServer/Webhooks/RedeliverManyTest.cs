using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Webhooks;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class RedeliverManyTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "deliveryIds": [
                "deliveryIds",
                "deliveryIds"
              ]
            }
            """;

        const string mockResponse = """
            {
              "redelivered": [
                {
                  "attempts": 1,
                  "completedAt": "2024-01-15T09:30:00.000Z",
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "durationMs": 1,
                  "endpointId": "endpointId",
                  "error": "timeout",
                  "eventId": "eventId",
                  "eventType": "post.scheduled",
                  "failureReason": "exhausted",
                  "id": "id",
                  "lastAttemptAt": "2024-01-15T09:30:00.000Z",
                  "nextAttemptAt": "2024-01-15T09:30:00.000Z",
                  "redeliveryOf": "redeliveryOf",
                  "responseExcerpt": "responseExcerpt",
                  "responseStatus": 1,
                  "status": "pending",
                  "workspaceExternalId": "workspaceExternalId",
                  "workspaceId": "workspaceId"
                },
                {
                  "attempts": 1,
                  "completedAt": "2024-01-15T09:30:00.000Z",
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "durationMs": 1,
                  "endpointId": "endpointId",
                  "error": "timeout",
                  "eventId": "eventId",
                  "eventType": "post.scheduled",
                  "failureReason": "exhausted",
                  "id": "id",
                  "lastAttemptAt": "2024-01-15T09:30:00.000Z",
                  "nextAttemptAt": "2024-01-15T09:30:00.000Z",
                  "redeliveryOf": "redeliveryOf",
                  "responseExcerpt": "responseExcerpt",
                  "responseStatus": 1,
                  "status": "pending",
                  "workspaceExternalId": "workspaceExternalId",
                  "workspaceId": "workspaceId"
                }
              ],
              "remaining": 1,
              "skipped": [
                {
                  "deliveryId": "deliveryId",
                  "reason": "alreadySent"
                },
                {
                  "deliveryId": "deliveryId",
                  "reason": "alreadySent"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/webhooks/deliveries/redeliver")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Webhooks.RedeliverManyAsync(
            new WebhookRedeliveryByIds
            {
                DeliveryIds = new List<string>() { "deliveryIds", "deliveryIds" },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "deliveryIds": [
                "deliveryIds"
              ]
            }
            """;

        const string mockResponse = """
            {
              "redelivered": [
                {
                  "attempts": 0,
                  "createdAt": "2026-11-26T09:00:00.000Z",
                  "endpointId": "019ac7b2-3d4e-7f5a-9b6c-7d8e9f0a1b2c",
                  "eventId": "019ae4b7-3c2d-7a10-9e4f-555555555553",
                  "eventType": "post.published",
                  "id": "019ae9c1-1a2b-7c3d-8e4f-5a6b7c8d9e0f",
                  "nextAttemptAt": "2026-11-26T09:00:00.000Z",
                  "redeliveryOf": "019ae4b8-0c1d-7e2f-8a3b-4c5d6e7f8a9b",
                  "status": "pending",
                  "workspaceId": "4f6c2a1e-8b3d-4e7a-9c21-5d0f3b8a6e14"
                }
              ],
              "remaining": 0,
              "skipped": [
                {
                  "deliveryId": "019ae4b8-2e3f-7a4b-9c5d-6e7f8a9b0c1d",
                  "reason": "alreadySent"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/webhooks/deliveries/redeliver")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Webhooks.RedeliverManyAsync(
            new WebhookRedeliveryByIds { DeliveryIds = new List<string>() { "deliveryIds" } }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
