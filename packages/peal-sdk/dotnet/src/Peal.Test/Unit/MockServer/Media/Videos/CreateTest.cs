using NUnit.Framework;
using Peal;
using Peal.Media_;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Media.Videos;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "aspect": "square",
              "prompt": "prompt"
            }
            """;

        const string mockResponse = """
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
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/videos/generations")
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

        var response = await Client.Media.Videos.CreateAsync(
            new VideoGenerationRequest
            {
                Aspect = ImageAspect.Square,
                DurationSeconds = null,
                ImageMediaId = null,
                Prompt = "prompt",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "aspect": "portrait",
              "durationSeconds": 8,
              "imageMediaId": "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
              "prompt": "Steam rising slowly from a cup of coffee on a wooden counter."
            }
            """;

        const string mockResponse = """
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
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/videos/generations")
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

        var response = await Client.Media.Videos.CreateAsync(
            new VideoGenerationRequest
            {
                Aspect = ImageAspect.Portrait,
                DurationSeconds = 8,
                ImageMediaId = "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
                Prompt = "Steam rising slowly from a cup of coffee on a wooden counter.",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
