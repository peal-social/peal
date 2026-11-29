using NUnit.Framework;
using Peal.Partner_;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Partner.Account;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListWorkspacesTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "next": "next",
              "total": 1,
              "workspaces": [
                {
                  "channels": 1,
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "externalId": "externalId",
                  "id": "id",
                  "name": "name"
                },
                {
                  "channels": 1,
                  "createdAt": "2024-01-15T09:30:00.000Z",
                  "externalId": "externalId",
                  "id": "id",
                  "name": "name"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/account/workspaces")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.Account.ListWorkspacesAsync(
            new ListWorkspacesAccountRequest()
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "total": 6,
              "workspaces": [
                {
                  "channels": 3,
                  "createdAt": "2026-11-10T13:00:00.000Z",
                  "externalId": "cust_4821",
                  "id": "8a3c5e7f-9b1d-4f2a-a4c6-e8f0a2b4c6d8",
                  "name": "Harbour Coffee"
                }
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/account/workspaces")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.Account.ListWorkspacesAsync(
            new ListWorkspacesAccountRequest()
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
