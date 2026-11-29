using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Assistant;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class SetImageProviderTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "model": "x"
            }
            """;

        const string mockResponse = """
            {
              "baseUrl": "baseUrl",
              "keySet": true,
              "keyUnreadable": true,
              "model": "model",
              "provider": "openai",
              "updatedAt": "2024-01-15T09:30:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/image-provider")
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

        var response = await Client.Assistant.SetImageProviderAsync(
            new ImageProviderChange
            {
                ApiKey = null,
                BaseUrl = null,
                Model = "x",
                Provider = null,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "apiKey": "sk-synthetic-image-key",
              "baseUrl": "https://images.example.com/v1",
              "model": "example-image-model",
              "provider": "openai-compatible"
            }
            """;

        const string mockResponse = """
            {
              "baseUrl": "https://images.example.com/v1",
              "keySet": true,
              "keyUnreadable": false,
              "model": "example-image-model",
              "provider": "openai-compatible",
              "updatedAt": "2026-11-02T16:50:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/image-provider")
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

        var response = await Client.Assistant.SetImageProviderAsync(
            new ImageProviderChange
            {
                ApiKey = "sk-synthetic-image-key",
                BaseUrl = "https://images.example.com/v1",
                Model = "example-image-model",
                Provider = AiImageProvider.OpenaiCompatible,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
