using NUnit.Framework;
using Peal.Automations;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Automations.Queues;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class SlotsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "nextFree": "2024-01-15T09:30:00.000Z",
              "noRoom": "noSlots",
              "slots": [
                {
                  "at": "2024-01-15T09:30:00.000Z",
                  "postId": "postId"
                },
                {
                  "at": "2024-01-15T09:30:00.000Z",
                  "postId": "postId"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/queues/queueId/slots")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.Queues.SlotsAsync(
            new SlotsQueuesRequest { QueueId = "queueId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "nextFree": "2026-11-25T09:30:00.000Z",
              "slots": [
                {
                  "at": "2026-11-23T09:30:00.000Z",
                  "postId": "019a6d2e-4c1b-7a3f-8e2d-1b9c4f7a2e10"
                },
                {
                  "at": "2026-11-25T09:30:00.000Z"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/queues/queueId/slots")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.Queues.SlotsAsync(
            new SlotsQueuesRequest { QueueId = "queueId" }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
