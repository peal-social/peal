using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Workspace.Invitations;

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
                "createdAt": "2024-01-15T09:30:00.000Z",
                "email": "email",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "inviterId": "inviterId",
                "role": "role"
              },
              {
                "createdAt": "2024-01-15T09:30:00.000Z",
                "email": "email",
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "inviterId": "inviterId",
                "role": "role"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/invitations")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Invitations.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
                "createdAt": "2026-11-20T15:30:00.000Z",
                "email": "sam@example.com",
                "expiresAt": "2026-11-27T15:30:00.000Z",
                "id": "0f4d2b6a-8c1e-4a3f-9b5d-7e2c4a6f8b1d",
                "inviterId": "7c1e9a42-3b5d-4f86-a0c2-9d4e6b8f1a37",
                "role": "editor"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/invitations")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Invitations.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
