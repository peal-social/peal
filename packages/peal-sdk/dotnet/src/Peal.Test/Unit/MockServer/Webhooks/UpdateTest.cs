using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Webhooks;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class UpdateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {}
            """;

        const string mockResponse = """
            {
              "channelIds": [
                "channelIds",
                "channelIds"
              ],
              "createdAt": "2024-01-15T09:30:00.000Z",
              "description": "description",
              "disabledAt": "2024-01-15T09:30:00.000Z",
              "disabledReason": "manual",
              "enabled": true,
              "eventTypes": [
                "post.scheduled",
                "post.scheduled"
              ],
              "failingSince": "2024-01-15T09:30:00.000Z",
              "headerNames": [
                "headerNames",
                "headerNames"
              ],
              "id": "id",
              "previousSecretExpiresAt": "2024-01-15T09:30:00.000Z",
              "scope": "workspace",
              "updatedAt": "2024-01-15T09:30:00.000Z",
              "url": "url",
              "workspaceIds": [
                "workspaceIds",
                "workspaceIds"
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/webhooks/endpointId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPatch()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Webhooks.UpdateAsync(
            new WebhookEndpointChange
            {
                EndpointId = "endpointId",
                ChannelIds = null,
                Description = null,
                Enabled = null,
                EventTypes = null,
                Headers = null,
                Url = null,
                WorkspaceIds = null,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "channelIds": [
                "019a8f10-2c3d-7e4f-8a5b-6c7d8e9f0a1b"
              ],
              "eventTypes": [
                "post.published",
                "post.failed",
                "post.unconfirmed"
              ]
            }
            """;

        const string mockResponse = """
            {
              "channelIds": [
                "channelIds"
              ],
              "createdAt": "2026-11-03T14:20:00.000Z",
              "description": "Order desk",
              "enabled": true,
              "eventTypes": [
                "post.published",
                "post.failed"
              ],
              "headerNames": [
                "X-Gateway-Token"
              ],
              "id": "019ac7b2-3d4e-7f5a-9b6c-7d8e9f0a1b2c",
              "scope": "workspace",
              "updatedAt": "2026-11-03T14:20:00.000Z",
              "url": "https://hooks.example.com/peal",
              "workspaceIds": [
                "workspaceIds"
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/webhooks/endpointId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPatch()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Webhooks.UpdateAsync(
            new WebhookEndpointChange
            {
                EndpointId = "endpointId",
                ChannelIds = new List<string>() { "019a8f10-2c3d-7e4f-8a5b-6c7d8e9f0a1b" },
                EventTypes = new List<SubscribableWebhookEventType>()
                {
                    SubscribableWebhookEventType.PostPublished,
                    SubscribableWebhookEventType.PostFailed,
                    SubscribableWebhookEventType.PostUnconfirmed,
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
