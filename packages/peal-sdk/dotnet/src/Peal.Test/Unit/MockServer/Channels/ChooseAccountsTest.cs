using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Channels;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ChooseAccountsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "accountIds": [
                "accountIds",
                "accountIds"
              ],
              "selection": "x"
            }
            """;

        const string mockResponse = """
            [
              {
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
              },
              {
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
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/connect/x/accounts")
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

        var response = await Client.Channels.ChooseAccountsAsync(
            new ChooseAccounts
            {
                Platform = Platform.X,
                AccountIds = new List<string>() { "accountIds", "accountIds" },
                Selection = "x",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "accountIds": [
                "100200300400500"
              ],
              "selection": "sel_synthetic_9b3d"
            }
            """;

        const string mockResponse = """
            [
              {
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
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/channels/connect/x/accounts")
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

        var response = await Client.Channels.ChooseAccountsAsync(
            new ChooseAccounts
            {
                Platform = Platform.X,
                AccountIds = new List<string>() { "100200300400500" },
                Selection = "sel_synthetic_9b3d",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
