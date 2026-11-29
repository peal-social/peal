using NUnit.Framework;
using Peal.Media_;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Media.Voiceovers;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "text": "text"
            }
            """;

        const string mockResponse = """
            {
              "aiGenerated": true,
              "altText": "altText",
              "byteSize": 1000000,
              "codec": "codec",
              "contentType": "image/gif",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "dimensions": {
                "height": 1,
                "width": 1
              },
              "durationMs": 1,
              "fileName": "fileName",
              "id": "id",
              "kind": "image",
              "pageCount": 1,
              "status": {
                "_tag": "pending"
              },
              "updatedAt": "2024-01-15T09:30:00.000Z",
              "url": "url"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/voiceovers")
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

        var response = await Client.Media.Voiceovers.CreateAsync(
            new VoiceoverRequest { Text = "text", Voice = null }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "text": "Our winter menu is here: three new drinks, all week long.",
              "voice": "example-voice"
            }
            """;

        const string mockResponse = """
            {
              "aiGenerated": false,
              "altText": "A barista pouring milk into a flat white on a wooden counter.",
              "byteSize": 482133,
              "contentType": "image/jpeg",
              "createdAt": "2026-11-03T10:12:00.000Z",
              "dimensions": {
                "height": 1350,
                "width": 1080
              },
              "fileName": "flat-white.jpg",
              "id": "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
              "kind": "image",
              "status": {
                "_tag": "ready"
              },
              "updatedAt": "2026-11-03T10:12:04.000Z",
              "url": "https://media.example.com/media/019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52.jpg?signature=synthetic"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/voiceovers")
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

        var response = await Client.Media.Voiceovers.CreateAsync(
            new VoiceoverRequest
            {
                Text = "Our winter menu is here: three new drinks, all week long.",
                Voice = "example-voice",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
