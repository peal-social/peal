using NUnit.Framework;
using Peal.Media_;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Media.Videos;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "generations": [
                {
                  "aspect": "square",
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "durationSeconds": 1,
                  "finishedAt": "2024-01-15T09:30:00.000Z",
                  "id": "id",
                  "imageMediaId": "imageMediaId",
                  "mediaId": "mediaId",
                  "reason": "unavailable",
                  "startedAt": "2024-01-15T09:30:00.000Z",
                  "status": "queued"
                },
                {
                  "aspect": "square",
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "durationSeconds": 1,
                  "finishedAt": "2024-01-15T09:30:00.000Z",
                  "id": "id",
                  "imageMediaId": "imageMediaId",
                  "mediaId": "mediaId",
                  "reason": "unavailable",
                  "startedAt": "2024-01-15T09:30:00.000Z",
                  "status": "queued"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/videos/generations")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Media.Videos.ListAsync(new ListVideosRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "generations": [
                {
                  "aspect": "portrait",
                  "createdAt": "2026-11-06T09:00:00.000Z",
                  "durationSeconds": 8,
                  "finishedAt": "2026-11-06T09:03:41.000Z",
                  "id": "019a5f73-4a0d-7e95-b2c1-8d6e3f7a9b20",
                  "imageMediaId": "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
                  "mediaId": "019a5f77-0c3e-7f12-a8d4-2b5c9e1f6a83",
                  "startedAt": "2026-11-06T09:00:02.000Z",
                  "status": "succeeded"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/videos/generations")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Media.Videos.ListAsync(new ListVideosRequest());
        JsonAssert.AreEqual(response, mockResponse);
    }
}
