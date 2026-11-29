using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;
using Peal.Workspace;

namespace Peal.Test.Unit.MockServer.Workspace.Invitations;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "email": "email",
              "role": "owner"
            }
            """;

        const string mockResponse = """
            {
              "createdAt": "2024-01-15T09:30:00.000Z",
              "email": "email",
              "expiresAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "inviterId": "inviterId",
              "role": "role"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/invitations")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Invitations.CreateAsync(
            new NewInvitation { Email = "email", Role = Role.Owner }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "email": "sam@example.com",
              "role": "editor"
            }
            """;

        const string mockResponse = """
            {
              "createdAt": "2026-11-20T15:30:00.000Z",
              "email": "sam@example.com",
              "expiresAt": "2026-11-27T15:30:00.000Z",
              "id": "0f4d2b6a-8c1e-4a3f-9b5d-7e2c4a6f8b1d",
              "inviterId": "7c1e9a42-3b5d-4f86-a0c2-9d4e6b8f1a37",
              "role": "editor"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/invitations")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Invitations.CreateAsync(
            new NewInvitation { Email = "sam@example.com", Role = Role.Editor }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
