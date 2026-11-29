using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Assistant;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ConnectProviderTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {}
            """;

        const string mockResponse = """
            {
              "baseUrl": "baseUrl",
              "keySet": true,
              "keyUnreadable": true,
              "provider": "anthropic",
              "updatedAt": "2024-01-15T09:30:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/providers/anthropic")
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

        var response = await Client.Assistant.ConnectProviderAsync(
            new AiProviderConnectionChange
            {
                Provider = AiProvider.Anthropic,
                ApiKey = null,
                BaseUrl = null,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "apiKey": "sk-synthetic-provider-key",
              "baseUrl": "https://ai.example.com/v1"
            }
            """;

        const string mockResponse = """
            {
              "baseUrl": "https://ai.example.com/v1",
              "keySet": true,
              "keyUnreadable": false,
              "provider": "openai-compatible",
              "updatedAt": "2026-11-02T16:40:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/providers/anthropic")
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

        var response = await Client.Assistant.ConnectProviderAsync(
            new AiProviderConnectionChange
            {
                Provider = AiProvider.Anthropic,
                ApiKey = "sk-synthetic-provider-key",
                BaseUrl = "https://ai.example.com/v1",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
