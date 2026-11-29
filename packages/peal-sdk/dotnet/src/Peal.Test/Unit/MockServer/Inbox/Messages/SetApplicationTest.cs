using NUnit.Framework;
using Peal.Inbox;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Inbox.Messages;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class SetApplicationTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "allowed": true,
              "clientId": "x"
            }
            """;

        const string mockResponse = """
            {
              "applications": [
                {
                  "clientId": "clientId",
                  "grantedAt": "2024-01-15T09:30:00.000Z",
                  "grantedBy": "grantedBy"
                },
                {
                  "clientId": "clientId",
                  "grantedAt": "2024-01-15T09:30:00.000Z",
                  "grantedBy": "grantedBy"
                }
              ],
              "channels": [
                {
                  "channelId": "channelId",
                  "enabledAt": "2024-01-15T09:30:00.000Z",
                  "enabledBy": "enabledBy"
                },
                {
                  "channelId": "channelId",
                  "enabledAt": "2024-01-15T09:30:00.000Z",
                  "enabledBy": "enabledBy"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/applications")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPut()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Messages.SetApplicationAsync(
            new SetApplicationMessagesRequest { Allowed = true, ClientId = "x" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "allowed": true,
              "clientId": "example-assistant"
            }
            """;

        const string mockResponse = """
            {
              "applications": [
                {
                  "clientId": "example-assistant",
                  "grantedAt": "2026-11-01T10:00:00.000Z",
                  "grantedBy": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29"
                }
              ],
              "channels": [
                {
                  "channelId": "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
                  "enabledAt": "2026-11-01T09:45:00.000Z",
                  "enabledBy": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/inbox/messages/applications")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPut()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Inbox.Messages.SetApplicationAsync(
            new SetApplicationMessagesRequest { Allowed = true, ClientId = "example-assistant" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
