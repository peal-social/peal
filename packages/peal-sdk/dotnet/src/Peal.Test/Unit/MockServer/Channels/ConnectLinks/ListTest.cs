using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Channels.ConnectLinks;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            [
              {
                "channelId": "channelId",
                "channelIds": [
                  "channelIds",
                  "channelIds"
                ],
                "connectedPlatforms": [
                  "x",
                  "x"
                ],
                "completedAt": "2024-01-15T09:30:00.000Z",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "failedAt": "2024-01-15T09:30:00.000Z",
                "failure": "platformNotSupported",
                "id": "id",
                "platform": "x",
                "platforms": [
                  "x",
                  "x"
                ],
                "returnUrl": "returnUrl",
                "status": "pending"
              },
              {
                "channelId": "channelId",
                "channelIds": [
                  "channelIds",
                  "channelIds"
                ],
                "connectedPlatforms": [
                  "x",
                  "x"
                ],
                "completedAt": "2024-01-15T09:30:00.000Z",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "failedAt": "2024-01-15T09:30:00.000Z",
                "failure": "platformNotSupported",
                "id": "id",
                "platform": "x",
                "platforms": [
                  "x",
                  "x"
                ],
                "returnUrl": "returnUrl",
                "status": "pending"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/connect-links")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Channels.ConnectLinks.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
                "channelIds": [
                  "channelIds"
                ],
                "connectedPlatforms": [
                  "x"
                ],
                "createdAt": "2026-11-20T10:00:00.000Z",
                "expiresAt": "2026-11-27T10:00:00.000Z",
                "id": "019a4c1e-8c3e-7f42-8d5a-6e9b3c7f2a21",
                "platform": "instagram",
                "platforms": [
                  "instagram",
                  "facebook"
                ],
                "returnUrl": "https://app.example.com/settings/social",
                "status": "pending"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/connect-links")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Channels.ConnectLinks.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
