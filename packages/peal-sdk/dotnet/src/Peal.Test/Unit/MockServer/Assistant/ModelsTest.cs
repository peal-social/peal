using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Assistant;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ModelsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "models": [
                {
                  "capability": "text",
                  "model": "model",
                  "provider": "anthropic",
                  "serverModel": true,
                  "updatedAt": "2024-01-15T09:30:00.000Z"
                },
                {
                  "capability": "text",
                  "model": "model",
                  "provider": "anthropic",
                  "serverModel": true,
                  "updatedAt": "2024-01-15T09:30:00.000Z"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/models")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Assistant.ModelsAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "models": [
                {
                  "capability": "text",
                  "model": "example-text-model",
                  "provider": "openai-compatible",
                  "serverModel": true,
                  "updatedAt": "2026-11-02T16:55:00.000Z"
                },
                {
                  "capability": "image",
                  "serverModel": true
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/models")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Assistant.ModelsAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
