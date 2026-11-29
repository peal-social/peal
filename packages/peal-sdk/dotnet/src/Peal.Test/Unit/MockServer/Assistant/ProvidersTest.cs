using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Assistant;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ProvidersTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "providers": [
                {
                  "baseUrl": "baseUrl",
                  "keySet": true,
                  "keyUnreadable": true,
                  "provider": "anthropic",
                  "updatedAt": "2024-01-15T09:30:00.000Z"
                },
                {
                  "baseUrl": "baseUrl",
                  "keySet": true,
                  "keyUnreadable": true,
                  "provider": "anthropic",
                  "updatedAt": "2024-01-15T09:30:00.000Z"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/providers")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Assistant.ProvidersAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "providers": [
                {
                  "baseUrl": "https://ai.example.com/v1",
                  "keySet": true,
                  "keyUnreadable": false,
                  "provider": "openai-compatible",
                  "updatedAt": "2026-11-02T16:40:00.000Z"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/assistant/providers")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Assistant.ProvidersAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
