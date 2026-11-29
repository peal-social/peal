using NUnit.Framework;
using Peal;
using Peal.Media_;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Media.Slideshows;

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
              "slides": [
                {
                  "mediaId": "mediaId"
                },
                {
                  "mediaId": "mediaId"
                }
              ]
            }
            """;

        const string mockResponse = """
            {
              "aspect": "square",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "durationSeconds": "Infinity",
              "finishedAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "imageMediaIds": [
                "imageMediaIds",
                "imageMediaIds"
              ],
              "mediaId": "mediaId",
              "reason": "unavailable",
              "sandbox": true,
              "startedAt": "2024-01-15T09:30:00.000Z",
              "status": "queued",
              "voiceoverMediaId": "voiceoverMediaId"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/slideshows")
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

        var response = await Client.Media.Slideshows.CreateAsync(
            new SlideshowRequest
            {
                Aspect = ImageAspect.Square,
                SecondsPerSlide = null,
                Slides = new List<Slide>()
                {
                    new Slide
                    {
                        Caption = null,
                        MediaId = "mediaId",
                        Motion = null,
                    },
                    new Slide
                    {
                        Caption = null,
                        MediaId = "mediaId",
                        Motion = null,
                    },
                },
                Transition = null,
                VoiceoverMediaId = null,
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
              "secondsPerSlide": 4,
              "slides": [
                {
                  "caption": "Winter blend",
                  "mediaId": "019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01",
                  "motion": "zoomIn"
                },
                {
                  "caption": "Back on Friday",
                  "mediaId": "019a6c91-2b3c-7d4e-9f50-6b7c8d9e0f12",
                  "motion": "slide"
                }
              ],
              "transition": "fade",
              "voiceoverMediaId": "019a6c92-3c4d-7e5f-a061-7c8d9e0f1a23"
            }
            """;

        const string mockResponse = """
            {
              "aspect": "portrait",
              "createdAt": "2026-11-18T14:02:00.000Z",
              "durationSeconds": 8,
              "finishedAt": "2026-11-18T14:03:10.000Z",
              "id": "019a7f56-7f80-7b92-8da3-1e2f3a4b5c6d",
              "imageMediaIds": [
                "019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01",
                "019a6c91-2b3c-7d4e-9f50-6b7c8d9e0f12"
              ],
              "mediaId": "019a7f57-8091-7ca3-9eb4-2f3a4b5c6d7e",
              "sandbox": false,
              "startedAt": "2026-11-18T14:02:05.000Z",
              "status": "succeeded",
              "voiceoverMediaId": "019a6c92-3c4d-7e5f-a061-7c8d9e0f1a23"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/slideshows")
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

        var response = await Client.Media.Slideshows.CreateAsync(
            new SlideshowRequest
            {
                Aspect = ImageAspect.Portrait,
                SecondsPerSlide = 4,
                Slides = new List<Slide>()
                {
                    new Slide
                    {
                        Caption = "Winter blend",
                        MediaId = "019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01",
                        Motion = SlideMotion.ZoomIn,
                    },
                    new Slide
                    {
                        Caption = "Back on Friday",
                        MediaId = "019a6c91-2b3c-7d4e-9f50-6b7c8d9e0f12",
                        Motion = SlideMotion.Slide,
                    },
                },
                Transition = SlideTransition.Fade,
                VoiceoverMediaId = "019a6c92-3c4d-7e5f-a061-7c8d9e0f1a23",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
