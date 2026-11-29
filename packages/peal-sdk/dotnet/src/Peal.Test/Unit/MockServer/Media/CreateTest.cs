using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Media;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "byteSize": 1000000,
              "contentType": "contentType"
            }
            """;

        const string mockResponse = """
            {
              "media": {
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
              },
              "upload": {
                "_tag": "single",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "request": {
                  "headers": {
                    "headers": "headers"
                  },
                  "method": "PUT",
                  "url": "url"
                }
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media")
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

        var response = await Client.Media.CreateAsync(
            new NewUpload
            {
                AltText = null,
                ByteSize = 1000000,
                ContentType = "contentType",
                FileName = null,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "byteSize": 24117248,
              "contentType": "video/mp4",
              "fileName": "opening-day.mp4"
            }
            """;

        const string mockResponse = """
            {
              "media": {
                "aiGenerated": false,
                "byteSize": 24117248,
                "contentType": "video/mp4",
                "createdAt": "2026-11-04T08:30:00.000Z",
                "fileName": "opening-day.mp4",
                "id": "019a5210-8e4b-7c03-a1d7-3f9b2e6c8d14",
                "kind": "video",
                "status": {
                  "_tag": "pending"
                },
                "updatedAt": "2026-11-04T08:30:00.000Z"
              },
              "upload": {
                "_tag": "multipart",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "partSize": 1,
                "parts": [
                  {
                    "byteSize": 1000000,
                    "partNumber": 1,
                    "request": {
                      "headers": {
                        "key": "value"
                      },
                      "method": "PUT",
                      "url": "url"
                    }
                  }
                ]
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media")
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

        var response = await Client.Media.CreateAsync(
            new NewUpload
            {
                ByteSize = 24117248,
                ContentType = "video/mp4",
                FileName = "opening-day.mp4",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
