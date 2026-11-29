using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Assistant;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class StatusTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "available": true,
              "dailyLimit": 1,
              "images": {
                "aspects": [
                  "square",
                  "square"
                ],
                "available": true,
                "dailyLimit": 1,
                "maxPromptLength": 1,
                "month": {
                  "allowance": 1,
                  "ceiling": {
                    "amount": 1,
                    "currency": "currency"
                  },
                  "most": 1,
                  "price": {
                    "cents": 1,
                    "per": 1
                  },
                  "priceConfirmed": true,
                  "resetsAt": "2024-01-15T09:30:00.000Z",
                  "used": 1
                },
                "reason": "paymentMethod",
                "requestCost": 1,
                "source": "workspace"
              },
              "maxTextLength": 1,
              "month": {
                "allowance": 1,
                "ceiling": {
                  "amount": 1,
                  "currency": "currency"
                },
                "most": 1,
                "price": {
                  "cents": 1,
                  "per": 1
                },
                "priceConfirmed": true,
                "resetsAt": "2024-01-15T09:30:00.000Z",
                "used": 1
              },
              "reason": "paymentMethod",
              "remaining": 1,
              "resetsAt": "2024-01-15T09:30:00.000Z",
              "slideshows": {
                "available": true,
                "dailyLimit": 1,
                "paymentMethodRequired": true,
                "provider": "anthropic",
                "remaining": 1,
                "sandbox": true
              },
              "source": "workspace",
              "transcriptions": {
                "available": true,
                "dailyLimit": 1,
                "maxBytes": 1,
                "provider": "anthropic",
                "remaining": 1
              },
              "videos": {
                "available": true,
                "dailyLimit": 1,
                "maxPromptLength": 1,
                "provider": "anthropic",
                "remaining": 1
              },
              "voiceovers": {
                "available": true,
                "dailyLimit": 1,
                "maxTextLength": 1,
                "provider": "anthropic",
                "remaining": 1
              }
            }
            """;

        Server
            .Given(
                WireMock.RequestBuilders.Request.Create().WithPath("/api/v1/assistant").UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Assistant.StatusAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "available": true,
              "dailyLimit": 100,
              "images": {
                "aspects": [
                  "square",
                  "landscape",
                  "portrait"
                ],
                "available": true,
                "dailyLimit": 100,
                "maxPromptLength": 1000,
                "requestCost": 5,
                "source": "server"
              },
              "maxTextLength": 5000,
              "remaining": 93,
              "resetsAt": "2026-11-07T00:00:00.000Z",
              "slideshows": {
                "available": false,
                "dailyLimit": 20,
                "paymentMethodRequired": false,
                "remaining": 20,
                "sandbox": false
              },
              "source": "server",
              "transcriptions": {
                "available": false,
                "dailyLimit": 50,
                "maxBytes": 25000000,
                "remaining": 50
              },
              "videos": {
                "available": false,
                "dailyLimit": 20,
                "maxPromptLength": 1000,
                "remaining": 20
              },
              "voiceovers": {
                "available": false,
                "dailyLimit": 50,
                "maxTextLength": 4000,
                "remaining": 50
              }
            }
            """;

        Server
            .Given(
                WireMock.RequestBuilders.Request.Create().WithPath("/api/v1/assistant").UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Assistant.StatusAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
