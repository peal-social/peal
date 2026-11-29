using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Links;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class GetTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "days": [
                {
                  "clicks": 1,
                  "day": "2023-01-15"
                },
                {
                  "clicks": 1,
                  "day": "2023-01-15"
                }
              ],
              "link": {
                "channelId": "channelId",
                "clicks": 1,
                "createdAt": "2024-01-15T09:30:00.000Z",
                "destination": "destination",
                "disabled": true,
                "id": "id",
                "part": 1,
                "postId": "postId",
                "shortUrl": "shortUrl",
                "targetId": "targetId"
              },
              "period": {
                "from": "2023-01-15",
                "to": "2023-01-15"
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/links/linkId")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Links.GetAsync(new GetLinksRequest { LinkId = "linkId" });
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "days": [
                {
                  "clicks": 9,
                  "day": "2026-11-28"
                },
                {
                  "clicks": 6,
                  "day": "2026-11-29"
                }
              ],
              "link": {
                "channelId": "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d",
                "clicks": 148,
                "createdAt": "2026-11-12T08:30:04.000Z",
                "destination": "https://example.com/menu/winter",
                "disabled": false,
                "id": "019a6e55-2c3d-7d41-a5e6-f7a8b9c0d1e2",
                "part": 0,
                "postId": "019a5c33-8e9f-7a10-b2c3-d4e5f6a7b8c9",
                "shortUrl": "https://example.com/l/k3Xq9",
                "targetId": "019a5c34-9fa0-7b21-83d4-e5f6a7b8c9d0"
              },
              "period": {
                "from": "2026-11-28",
                "to": "2026-11-29"
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/links/linkId")
                    .WithParam("from", "2026-11-29")
                    .WithParam("to", "2026-11-29")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Links.GetAsync(
            new GetLinksRequest
            {
                LinkId = "linkId",
                From = new DateOnly(2026, 11, 29),
                To = new DateOnly(2026, 11, 29),
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
