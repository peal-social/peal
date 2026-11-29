using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Channels;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CompleteConnectTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "state": "x"
            }
            """;

        const string mockResponse = """
            {
              "_tag": "connected",
              "channel": {
                "avatarUrl": "avatarUrl",
                "connection": "instagramLogin",
                "displayName": "displayName",
                "handle": "handle",
                "id": "id",
                "label": "label",
                "platform": "x",
                "status": {
                  "_tag": "active"
                },
                "tokenExpiresAt": "2024-01-15T09:30:00.000Z"
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/connect/x/callback")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Channels.CompleteConnectAsync(
            new ConnectCallback
            {
                Platform = Platform.X,
                Code = null,
                Error = null,
                Iss = null,
                State = "x",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "code": "code_synthetic_7c1e",
              "state": "st_synthetic_4f2a"
            }
            """;

        const string mockResponse = """
            {
              "_tag": "connected",
              "channel": {
                "avatarUrl": "https://cdn.example.com/avatars/harbour-coffee.jpg",
                "displayName": "Harbour Coffee",
                "handle": "harbourcoffee.example.com",
                "id": "019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f10",
                "label": "Main account",
                "platform": "bluesky",
                "status": {
                  "_tag": "active"
                }
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/connect/x/callback")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Channels.CompleteConnectAsync(
            new ConnectCallback
            {
                Platform = Platform.X,
                Code = "code_synthetic_7c1e",
                State = "st_synthetic_4f2a",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
