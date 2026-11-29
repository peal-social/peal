using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Ads;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListConnectionsTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            [
              {
                "access": "working",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "grantedBy": "grantedBy",
                "id": "id",
                "maySpend": true,
                "network": "meta"
              },
              {
                "access": "working",
                "createdAt": "2024-01-15T09:30:00.000Z",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "grantedBy": "grantedBy",
                "id": "id",
                "maySpend": true,
                "network": "meta"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/connections")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.ListConnectionsAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
                "access": "working",
                "createdAt": "2026-11-04T10:09:00.000Z",
                "expiresAt": "2027-01-03T10:09:00.000Z",
                "grantedBy": "019a3f2b-6c1d-7a42-8e5f-1b2c3d4e5f60",
                "id": "019a4b10-2e3f-7c41-9a5b-6c7d8e9f0a12",
                "maySpend": true,
                "network": "meta"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/ads/connections")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Ads.ListConnectionsAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
