using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Webhooks;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class RotateSecretTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "endpoint": {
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
              },
              "secret": "secret"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/webhooks/endpointId/secret")
                    .UsingPost()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Webhooks.RotateSecretAsync(
            new RotateSecretWebhooksRequest { EndpointId = "endpointId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "endpoint": {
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
              },
              "secret": "whsec_synthetic_c2FtcGxlLXNpZ25pbmctc2VjcmV0"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/webhooks/endpointId/secret")
                    .UsingPost()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Webhooks.RotateSecretAsync(
            new RotateSecretWebhooksRequest { EndpointId = "endpointId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
