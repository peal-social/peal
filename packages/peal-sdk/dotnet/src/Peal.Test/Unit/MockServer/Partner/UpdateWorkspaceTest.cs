using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Partner;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class UpdateWorkspaceTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {}
            """;

        const string mockResponse = """
            {
              "channels": 1,
              "createdAt": "2024-01-15T09:30:00.000Z",
              "externalId": "externalId",
              "id": "id",
              "name": "name"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/workspaces/workspaceId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPatch()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.UpdateWorkspaceAsync(
            new CustomerWorkspaceChange
            {
                WorkspaceId = "workspaceId",
                ExternalId = null,
                Name = null,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "name": "Harbour Coffee Roasters"
            }
            """;

        const string mockResponse = """
            {
              "channels": 3,
              "createdAt": "2026-11-10T13:00:00.000Z",
              "externalId": "cust_4821",
              "id": "8a3c5e7f-9b1d-4f2a-a4c6-e8f0a2b4c6d8",
              "name": "Harbour Coffee"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/workspaces/workspaceId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPatch()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.UpdateWorkspaceAsync(
            new CustomerWorkspaceChange
            {
                WorkspaceId = "workspaceId",
                Name = "Harbour Coffee Roasters",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
