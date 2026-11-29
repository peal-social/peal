using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Automations.Queues;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            [
              {
                "channelIds": [
                  "channelIds",
                  "channelIds"
                ],
                "channelSetId": "channelSetId",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "isDefault": true,
                "name": "name",
                "slots": [
                  {
                    "day": "monday",
                    "time": "time"
                  },
                  {
                    "day": "monday",
                    "time": "time"
                  }
                ],
                "timeZone": "timeZone",
                "unavailableChannelIds": [
                  "unavailableChannelIds",
                  "unavailableChannelIds"
                ]
              },
              {
                "channelIds": [
                  "channelIds",
                  "channelIds"
                ],
                "channelSetId": "channelSetId",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "isDefault": true,
                "name": "name",
                "slots": [
                  {
                    "day": "monday",
                    "time": "time"
                  },
                  {
                    "day": "monday",
                    "time": "time"
                  }
                ],
                "timeZone": "timeZone",
                "unavailableChannelIds": [
                  "unavailableChannelIds",
                  "unavailableChannelIds"
                ]
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/queues")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.Queues.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
                "channelIds": [
                  "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
                  "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45"
                ],
                "createdAt": "2026-11-03T08:30:00.000Z",
                "id": "019a5a12-3b4c-7d5e-8f60-7a8b9c0d1e2f",
                "isDefault": true,
                "name": "Weekday mornings",
                "slots": [
                  {
                    "day": "monday",
                    "time": "09:30"
                  },
                  {
                    "day": "wednesday",
                    "time": "09:30"
                  },
                  {
                    "day": "friday",
                    "time": "11:00"
                  }
                ],
                "timeZone": "Europe/London",
                "unavailableChannelIds": [
                  "unavailableChannelIds"
                ]
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/automations/queues")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Automations.Queues.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
