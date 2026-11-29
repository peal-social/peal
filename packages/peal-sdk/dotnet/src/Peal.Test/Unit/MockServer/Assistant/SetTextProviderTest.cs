using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Assistant;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class SetTextProviderTest : BaseMockServerTest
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
              "kind": "anthropic",
              "model": "model",
              "provider": "anthropic",
              "updatedAt": "2024-01-15T09:30:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/text-provider")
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

        var response = await Client.Assistant.SetTextProviderAsync(
            new TextProviderChange
            {
                ApiKey = null,
                BaseUrl = null,
                Kind = null,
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
              "apiKey": "sk-synthetic-text-key",
              "baseUrl": "https://text.example.com/v1",
              "kind": "openai-compatible",
              "model": "example-text-model",
              "provider": "openai-compatible"
            }
            """;

        const string mockResponse = """
            {
              "baseUrl": "https://text.example.com/v1",
              "keySet": true,
              "keyUnreadable": false,
              "kind": "openai-compatible",
              "model": "example-text-model",
              "provider": "openai-compatible",
              "updatedAt": "2026-11-02T16:45:00.000Z"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/text-provider")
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

        var response = await Client.Assistant.SetTextProviderAsync(
            new TextProviderChange
            {
                ApiKey = "sk-synthetic-text-key",
                BaseUrl = "https://text.example.com/v1",
                Kind = TextProviderKind.OpenaiCompatible,
                Model = "example-text-model",
                Provider = AiProvider.OpenaiCompatible,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
